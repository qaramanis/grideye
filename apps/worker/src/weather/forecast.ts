// The calculation of the extreme-weather forecast (wx-forecast-v1, docs/WEATHER_FORECAST.md), ported from
// the old app (apps/api/app/risk/weather_forecast.py). Pure functions: the fetched Open-Meteo blocks in,
// the forecast items out. Code calculates every number; nothing here is synthetic.
//
//   probability = mean over the ensembles of (members over the threshold / members)
//   one item per place and hazard: the worst day of the next days (rivers: the first day over the 2-year flood)
//   validation  = disputed when one ensemble is below 5 % (noise), reported when both ensembles reach 20 %
//                 or the previous run had the same hazard, place and day; unconfirmed otherwise
import type { WeatherKind } from "@grideye/shared";
import { WEATHER } from "../config";
import { POINTS, RIVERS } from "./points";
import {
  type Classification,
  classify,
  ENSEMBLE_KINDS,
  type EnsembleKind,
  icingPct,
  icsFor,
  LABEL,
  over,
  RULES,
  roundHalfEven,
  wildfirePct,
} from "./rules";

export const HOURLY = [
  "temperature_2m",
  "relative_humidity_2m",
  "wind_speed_10m",
  "wind_gusts_10m",
  "precipitation",
  "snowfall",
] as const;
type HourlyVar = (typeof HOURLY)[number];

export const MODELS = { ecmwf_ifs025: "ECMWF IFS ENS", icon_seamless: "DWD ICON-EPS" } as const;
export const MODEL_LABEL: Record<string, string> = {
  ...MODELS,
  multimodel: "Multi-model (ECMWF, ICON, GFS, Météo-France, KNMI, DMI, UKMO)",
};

export const SOURCES = [
  {
    name: "ECMWF IFS ENS via Open-Meteo ensemble API",
    licence: "CC BY 4.0 (Open-Meteo); ECMWF open data CC BY 4.0",
  },
  {
    name: "DWD ICON-EPS via Open-Meteo ensemble API",
    licence: "CC BY 4.0 (Open-Meteo); DWD open data",
  },
  {
    name: "GloFAS v4 (Copernicus Emergency Management Service) via Open-Meteo flood API",
    licence: "CC BY 4.0, Copernicus EMS attribution",
  },
] as const;

/** One location of an Open-Meteo answer: `hourly` or `daily` columns, with `<var>_memberNN` for each member. */
export interface OpenMeteoBlock {
  hourly?: Record<string, (number | null)[] | string[] | undefined>;
  daily?: Record<string, (number | null)[] | string[] | undefined>;
}

type Column = (number | null)[];

/** All ensemble members of one variable: the control run (`var`) and `var_member01` ... `var_memberNN`. */
export function members(block: Record<string, unknown> | undefined, variable: string): Column[] {
  const out: Column[] = [];
  for (const [key, value] of Object.entries(block ?? {})) {
    if (!Array.isArray(value)) continue;
    const isMember =
      key === variable ||
      (key.startsWith(`${variable}_member`) && /^\d+$/.test(key.slice(variable.length + 7)));
    if (isMember && value.some((x) => x !== null)) out.push(value as Column);
  }
  return out;
}

/** Daily hazard metrics of one member on one UTC day. */
type MemberDay = Partial<Record<EnsembleKind | "icing_severe", number>>;

/** For each UTC day: one set of daily hazard metrics per member. A missing variable gives no metric. */
export function memberDays(block: OpenMeteoBlock): Map<string, MemberDay[]> {
  const hourly = block.hourly ?? {};
  const times = (hourly.time as string[] | undefined) ?? [];
  const cols = Object.fromEntries(HOURLY.map((v) => [v, members(hourly, v)])) as Record<
    HourlyVar,
    Column[]
  >;
  const n = cols.temperature_2m.length;
  const days = new Map<string, MemberDay[]>();
  for (let m = 0; m < n; m++) {
    const per = new Map<
      string,
      {
        tmin: number;
        tmax: number;
        gust: number | null;
        precip: number | null;
        snow: number | null;
        icingH: number;
        icingH70: number;
        fire: number;
        hasRh: boolean;
      }
    >();
    for (let i = 0; i < times.length; i++) {
      const val = (v: HourlyVar): number | null => {
        const c = cols[v];
        if (c.length === 0) return null;
        const x = (c[m < c.length ? m : 0] ?? [])[i];
        return x === null || x === undefined ? null : Number(x);
      };
      const t = val("temperature_2m");
      if (t === null) continue;
      const day = times[i]!.slice(0, 10);
      let d = per.get(day);
      if (!d) {
        d = {
          tmin: 99,
          tmax: -99,
          gust: null,
          precip: null,
          snow: null,
          icingH: 0,
          icingH70: 0,
          fire: 0,
          hasRh: false,
        };
        per.set(day, d);
      }
      const rh = val("relative_humidity_2m");
      const wind = val("wind_speed_10m");
      const gust = val("wind_gusts_10m");
      const pr = val("precipitation");
      const sn = val("snowfall");
      d.tmin = Math.min(d.tmin, t);
      d.tmax = Math.max(d.tmax, t);
      if (gust !== null) d.gust = Math.max(d.gust ?? 0, gust);
      if (pr !== null) d.precip = (d.precip ?? 0) + pr;
      if (sn !== null) d.snow = (d.snow ?? 0) + sn;
      if (rh !== null) {
        const ic = icingPct(t, rh, wind ?? 0, (pr ?? 0) + (sn ?? 0));
        if (ic !== null && ic >= 50) d.icingH += 1;
        if (ic !== null && ic >= 70) d.icingH70 += 1;
        if (wind !== null) {
          const wf = wildfirePct(t, rh, wind);
          if (wf !== null) d.fire = Math.max(d.fire, wf);
        }
      }
      // As in the old app: the last hour of the day decides if the humidity rules count.
      d.hasRh = rh !== null;
    }
    for (const [day, d] of per) {
      const metrics: MemberDay = { cold: d.tmin, heat: d.tmax };
      if (d.gust !== null) metrics.storm = d.gust;
      if (d.precip !== null) metrics.rain = d.precip;
      if (d.snow !== null) metrics.snow = d.snow;
      if (d.hasRh) {
        metrics.icing = d.icingH;
        metrics.icing_severe = d.icingH70;
        metrics.wildfire = d.fire;
      }
      const list = days.get(day) ?? [];
      list.push(metrics);
      days.set(day, list);
    }
  }
  return days;
}

/** Statistics of one hazard on one day, over the members of one ensemble. */
export interface ModelStats {
  members: number;
  over: number;
  pct: number;
  severePct: number;
  median: number;
  extreme: number;
  p10: number;
  p90: number;
}

function median(sorted: number[]): number {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

const quantile = (sorted: number[], q: number) => sorted[Math.floor(q * (sorted.length - 1))]!;

/** `<kind>|<day>` -> share of members over the event level and over the severe level, and the spread. */
export function dayProbs(days: Map<string, MemberDay[]>): Map<string, ModelStats> {
  const out = new Map<string, ModelStats>();
  for (const [day, ms] of days) {
    for (const kind of ENSEMBLE_KINDS) {
      const withKind = ms.filter((m) => m[kind] !== undefined);
      const vals = withKind.map((m) => m[kind]!);
      if (vals.length < 5) continue;
      const rule = RULES[kind];
      const nEvent = vals.filter((v) => over(kind, v, rule.event)).length;
      const nSevere =
        kind === "icing"
          ? withKind.filter((m) => (m.icing_severe ?? 0) >= rule.severe).length
          : vals.filter((v) => over(kind, v, rule.severe)).length;
      const s = [...vals].sort((a, b) => a - b);
      out.set(`${kind}|${day}`, {
        members: vals.length,
        over: nEvent,
        pct: roundHalfEven((100 * nEvent) / vals.length),
        severePct: roundHalfEven((100 * nSevere) / vals.length),
        median: roundHalfEven(median(s), 1),
        extreme: roundHalfEven(kind === "cold" ? s[0]! : s[s.length - 1]!, 1),
        p10: roundHalfEven(quantile(s, 0.1), 1),
        p90: roundHalfEven(quantile(s, 0.9), 1),
      });
    }
  }
  return out;
}

// ─── Rivers ─────────────────────────────────────────────────────────────────────────────────────

/** The 2-year and 5-year flood discharge (m³/s) of one river point, from the 1991-2020 annual maxima. */
export interface RiverLevels {
  q2: number;
  q5: number;
  years: number;
  meanFlow: number;
}

/** Empirical return levels: the median and the 80th percentile of the annual maxima. */
export function returnLevels(history: OpenMeteoBlock): RiverLevels | null {
  const daily = history.daily ?? {};
  const times = (daily.time as string[] | undefined) ?? [];
  const flows = (daily.river_discharge as Column | undefined) ?? [];
  const byYear = new Map<number, number>();
  const all: number[] = [];
  times.forEach((t, i) => {
    const q = flows[i];
    if (q === null || q === undefined) return;
    all.push(q);
    const year = Number(t.slice(0, 4));
    byYear.set(year, Math.max(byYear.get(year) ?? 0, q));
  });
  const am = [...byYear.values()].sort((a, b) => a - b);
  if (am.length < 15 || am[am.length - 1]! <= 0) return null;
  return {
    q2: roundHalfEven(median(am), 1),
    q5: roundHalfEven(am[Math.min(am.length - 1, Math.ceil(0.8 * am.length) - 1)]!, 1),
    years: am.length,
    meanFlow: roundHalfEven(all.reduce((a, b) => a + b, 0) / all.length, 1),
  };
}

/** Share of GloFAS members whose peak of the next days reaches the 2-year (and 5-year) flood. */
export function floodProbs(
  forecast: OpenMeteoBlock,
  levels: RiverLevels,
): (ModelStats & { day: string }) | null {
  const daily = forecast.daily ?? {};
  const ms = members(daily, "river_discharge");
  const times = (daily.time as string[] | undefined) ?? [];
  if (ms.length < 5 || times.length === 0) return null;
  const peaks: { q: number; t: string }[] = [];
  for (const m of ms) {
    let peak: { q: number; t: string } | null = null;
    for (let i = 0; i < m.length; i++) {
      const q = m[i];
      const t = times[i];
      if (q === null || q === undefined || t === undefined) continue;
      // As Python max() of (q, t) in the old app: the highest flow, then the later day.
      if (!peak || q > peak.q || (q === peak.q && t > peak.t)) peak = { q, t };
    }
    if (peak) peaks.push(peak);
  }
  if (peaks.length === 0) return null;
  const q = peaks.map((p) => p.q).sort((a, b) => a - b);
  const overQ2 = peaks.filter((p) => p.q >= levels.q2);
  const first = overQ2.map((p) => p.t).sort()[0];
  return {
    members: peaks.length,
    over: overQ2.length,
    pct: roundHalfEven((100 * overQ2.length) / peaks.length),
    severePct: roundHalfEven((100 * peaks.filter((p) => p.q >= levels.q5).length) / peaks.length),
    median: roundHalfEven(median(q), 1),
    extreme: roundHalfEven(q[q.length - 1]!, 1),
    p10: roundHalfEven(quantile(q, 0.1), 1),
    p90: roundHalfEven(quantile(q, 0.9), 1),
    day: first ?? times[0]!,
  };
}

// ─── Build ──────────────────────────────────────────────────────────────────────────────────────

export interface ForecastItem extends Classification {
  key: string;
  kind: WeatherKind;
  label: string;
  point: string;
  place: string;
  country: string;
  lat: number;
  lon: number;
  day: string;
  pct: number;
  severePct: number;
  ics: number;
  models: Record<string, Record<string, unknown>>;
  agree: boolean;
  persistent: boolean;
  validation: "reported" | "unconfirmed" | "disputed";
  rule: string;
  unit: string;
  daysOver: string[];
}

/** One river point: its GloFAS forecast and its return levels (stored or new). */
export interface RiverInput {
  forecast: OpenMeteoBlock;
  levels: RiverLevels | null;
}

export interface BuildInput {
  /** Blocks of each ensemble model, in the order of POINTS. */
  ensembles: Record<string, OpenMeteoBlock[]>;
  /** In the order of RIVERS; null when the flood API failed. */
  rivers: RiverInput[] | null;
  /** `<point>|<kind>|<day>` -> pct of the previous run that succeeded. */
  previous: Map<string, number>;
  now: Date;
}

const SHOW_ORDER = { popup: 0, map: 1, noise: 2 } as const;

/** Ensemble and flood blocks -> the forecast items, classified and sorted (pop-up first). */
export function buildForecast(input: BuildInput) {
  const { ensembles, rivers, previous, now } = input;
  const today = now.toISOString().slice(0, 10);
  const perModel = Object.fromEntries(
    Object.entries(ensembles).map(([model, blocks]) => [
      model,
      blocks.map((block) => dayProbs(memberDays(block))),
    ]),
  );
  const coverage = Object.fromEntries(
    Object.entries(perModel).map(([model, perPoint]) => [
      model,
      {
        points: perPoint.filter((p) => p.size > 0).length,
        hazards: [
          ...new Set(perPoint.flatMap((p) => [...p.keys()].map((k) => k.split("|")[0]!))),
        ].sort(),
      },
    ]),
  );

  const unclassified: Omit<ForecastItem, keyof Classification>[] = [];
  POINTS.forEach((pt, idx) => {
    const keys = new Set<string>();
    for (const perPoint of Object.values(perModel)) {
      for (const key of perPoint[idx]?.keys() ?? []) keys.add(key);
    }
    const best = new Map<WeatherKind, Omit<ForecastItem, keyof Classification>>();
    const daysOver = new Map<WeatherKind, Set<string>>();
    for (const key of keys) {
      const [kindText, day] = key.split("|") as [EnsembleKind, string];
      const kind: WeatherKind = kindText;
      if (day < today) continue;
      const byModel: Record<string, ModelStats> = {};
      for (const [model, perPoint] of Object.entries(perModel)) {
        const stats = perPoint[idx]?.get(key);
        if (stats) byModel[model] = stats;
      }
      const stats = Object.values(byModel);
      const pct = roundHalfEven(stats.reduce((a, s) => a + s.pct, 0) / stats.length);
      if (pct < WEATHER.minPct) continue;
      const severePct = roundHalfEven(stats.reduce((a, s) => a + s.severePct, 0) / stats.length);
      // Three independent models of the multi-model fallback agree.
      const agree =
        (stats.length >= 2 && stats.every((s) => s.pct >= WEATHER.agreePct)) ||
        (byModel.multimodel !== undefined && byModel.multimodel.over >= 3);
      const persistent = (previous.get(`${pt.key}|${kind}|${day}`) ?? 0) >= WEATHER.minPct;
      const disputed =
        stats.length >= 2 && Math.min(...stats.map((s) => s.pct)) < WEATHER.disputePct;
      const item: Omit<ForecastItem, keyof Classification> = {
        key: `wx-${kind}-${pt.key}-${day.replaceAll("-", "")}`,
        kind,
        label: LABEL[kind],
        point: pt.key,
        place: pt.name,
        country: pt.country,
        lat: pt.lat,
        lon: pt.lon,
        day,
        pct,
        severePct,
        ics: icsFor(kind, severePct),
        models: Object.fromEntries(
          Object.entries(byModel).map(([model, s]) => [MODEL_LABEL[model] ?? model, { ...s }]),
        ),
        agree,
        persistent,
        validation: disputed ? "disputed" : agree || persistent ? "reported" : "unconfirmed",
        rule: RULES[kind].text,
        unit: RULES[kind].unit,
        daysOver: [],
      };
      const set = daysOver.get(kind) ?? new Set<string>();
      set.add(day);
      daysOver.set(kind, set);
      const current = best.get(kind);
      // The highest share, then the highest severe share, then the earliest day.
      const better =
        !current ||
        pct > current.pct ||
        (pct === current.pct &&
          (severePct > current.severePct ||
            (severePct === current.severePct && day < current.day)));
      if (better) best.set(kind, item);
    }
    for (const [kind, item] of best) {
      unclassified.push({ ...item, daysOver: [...(daysOver.get(kind) ?? [])].sort() });
    }
  });

  let riverStatus = "not fetched";
  if (rivers) {
    let ok = 0;
    RIVERS.forEach((rv, idx) => {
      const river = rivers[idx];
      if (!river?.levels) return;
      const fp = floodProbs(river.forecast, river.levels);
      if (!fp) return;
      ok += 1;
      if (fp.pct < WEATHER.minPct) return;
      const persistent = (previous.get(`${rv.key}|river_flood|${fp.day}`) ?? 0) >= WEATHER.minPct;
      const { day, ...stats } = fp;
      unclassified.push({
        key: `wx-river_flood-${rv.key}-${day.replaceAll("-", "")}`,
        kind: "river_flood",
        label: LABEL.river_flood,
        point: rv.key,
        place: rv.name,
        country: rv.country,
        lat: rv.lat,
        lon: rv.lon,
        day,
        pct: fp.pct,
        severePct: fp.severePct,
        ics: icsFor("river_flood", fp.severePct),
        models: {
          "GloFAS v4 ensemble": {
            ...stats,
            day,
            q2: river.levels.q2,
            q5: river.levels.q5,
            years: river.levels.years,
          },
        },
        agree: false,
        persistent,
        validation: persistent || fp.pct >= 50 ? "reported" : "unconfirmed",
        rule: RULES.river_flood.text,
        unit: "m³/s",
        daysOver: [day],
      });
    });
    riverStatus = `${ok} of ${RIVERS.length} river points`;
  }

  const items: ForecastItem[] = unclassified.map((item) => ({ ...item, ...classify(item, now) }));
  items.sort(
    (a, b) =>
      SHOW_ORDER[a.show] - SHOW_ORDER[b.show] ||
      b.pct - a.pct ||
      (a.day < b.day ? -1 : a.day > b.day ? 1 : 0),
  );
  const counts = {
    popup: items.filter((i) => i.show === "popup").length,
    map: items.filter((i) => i.show === "map").length,
    noise: items.filter((i) => i.show === "noise").length,
    total: items.length,
  };
  return { items, counts, coverage: { ensembles: coverage, rivers: riverStatus } };
}
