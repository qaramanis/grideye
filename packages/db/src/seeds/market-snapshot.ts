// Market data of DE, GB, FR and NL (TASKS.md T3.9): a snapshot of the GridEye app of troullos (tables
// market_series and market_observations), taken on 2026-12-10, in data/reference/. Load, day-ahead
// price, generation by fuel, cross-border flows and storage (Energy-Charts, Elexon BMRS) and weather
// (Open-Meteo), from 24 Nov to 13 Dec 2026. The rows are `reference` data, not live data. No page shows
// them yet (user decision, 2026-12-10). The seed writes them again on each run (upsert by key and time).
import { parseCsv } from "@grideye/shared";
import { sql } from "drizzle-orm";
import type { Db } from "../index";
import { observation, series } from "../schema";
import { parsePgTime, readRepoFile } from "./reference-files";

const SERIES_FILE = "data/reference/market_series_de_gb_fr_nl.csv";
const OBSERVATIONS_FILE =
  "data/reference/market_observations_de_gb_fr_nl_2026-11-24_2026-12-13.csv";
const ORIGIN =
  "Snapshot of the GridEye app of troullos (table market_series), taken on 2026-12-10.";
const BATCH = 5000;

/** The most common step of a series, as an ISO 8601 duration (PT15M, PT60M). */
function frequencies(points: Record<string, string>[]): Map<string, string> {
  const counts = new Map<string, Map<string, number>>();
  for (const point of points) {
    const key = point.series_key ?? "";
    const step = point.duration_minutes ?? "";
    if (!step) continue;
    const byStep = counts.get(key) ?? new Map<string, number>();
    byStep.set(step, (byStep.get(step) ?? 0) + 1);
    counts.set(key, byStep);
  }
  const result = new Map<string, string>();
  for (const [key, byStep] of counts) {
    const [step] = [...byStep.entries()].sort((a, b) => b[1] - a[1])[0] ?? [];
    if (step) result.set(key, `PT${step}M`);
  }
  return result;
}

export async function seedMarketSnapshot(db: Db): Promise<number> {
  const seriesRows = parseCsv(readRepoFile(SERIES_FILE));
  const points = parseCsv(readRepoFile(OBSERVATIONS_FILE));
  const steps = frequencies(points);

  const values = seriesRows.map((row) => {
    if (!row.key || !row.label || !row.unit || !row.attribution) {
      throw new Error(
        `market snapshot: series ${row.key ?? "?"} has no key, label, unit or attribution`,
      );
    }
    return {
      key: row.key,
      name: `${row.country} ${row.label}`,
      unit: row.unit,
      frequency: steps.get(row.key) ?? null,
      description: `${row.category} (${row.group}) from ${row.source}, upstream name "${row.upstream_name}". ${ORIGIN}`,
      // The attribution and the licence note of the source, word for word.
      licenceNote: [row.attribution, row.license_note].filter((text) => text).join(" "),
      dataOrigin: "reference" as const,
    };
  });

  const stored = await db
    .insert(series)
    .values(values)
    .onConflictDoUpdate({
      target: series.key,
      set: {
        name: sql`excluded.name`,
        unit: sql`excluded.unit`,
        frequency: sql`excluded.frequency`,
        description: sql`excluded.description`,
        licenceNote: sql`excluded.licence_note`,
        dataOrigin: sql`excluded.data_origin`,
        updatedAt: sql`now()`,
      },
    })
    .returning({ id: series.id, key: series.key });
  const idByKey = new Map(stored.map((row) => [row.key, row.id]));

  for (let start = 0; start < points.length; start += BATCH) {
    const batch = points.slice(start, start + BATCH).map((point) => {
      const seriesId = idByKey.get(point.series_key ?? "");
      if (!seriesId) throw new Error(`market snapshot: no series ${point.series_key}`);
      const value = Number(point.value);
      if (point.value === "" || !Number.isFinite(value)) {
        throw new Error(
          `market snapshot: ${point.series_key} has no value at ${point.observed_at}`,
        );
      }
      return { seriesId, ts: parsePgTime(point.observed_at ?? ""), value };
    });
    await db
      .insert(observation)
      .values(batch)
      .onConflictDoUpdate({
        target: [observation.seriesId, observation.ts],
        set: { value: sql`excluded.value` },
      });
  }
  return points.length;
}
