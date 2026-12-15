// The scenarios of the live map, server side (TASKS.md T7.15), on the demo snapshot: the stored engine
// runs that the map can draw. Every number on the map comes from the engine, calculated before the
// snapshot was taken.
import "server-only";
import {
  type MapScenarioDetail,
  type MapScenarioList,
  mapScenarioListSchema,
} from "@grideye/shared";
import { getScenarioRun } from "./scenarios";
import { requireSnapshotJson } from "./snapshot";

/** The scenario picker of the map. */
export async function listMapScenarios(): Promise<MapScenarioList> {
  return mapScenarioListSchema.parse(await requireSnapshotJson<MapScenarioList>("map-scenarios.json"));
}

/** One run for the map. Null: no such run. */
export async function getMapScenario(runId: string): Promise<MapScenarioDetail | null> {
  const run = await getScenarioRun(runId);
  return run ? { run } : null;
}
