// The scenarios of the live map, server side (TASKS.md T7.15). The map plays a stored engine run
// (`sim_run`, kind `scenario_run`): the runs of the Scenario Builder. Every number on the map comes from
// the engine. The three demo stories with their made-up posts are removed (user request, 2026-12-10).
import "server-only";
import { simRun } from "@grideye/db";
import {
  type MapScenarioDetail,
  type MapScenarioList,
  mapScenarioListSchema,
  SCENARIO_RUN_KIND,
} from "@grideye/shared";
import { and, desc, eq, sql } from "drizzle-orm";
import { getDb } from "./db";
import { getScenarioRun } from "./scenarios";

/** The newest runs that the picker lists. The person can search them. */
const RUN_LIMIT = 60;

const finished = sql<Date | string | null>`coalesce(${simRun.finishedAt}, ${simRun.createdAt})`;
const runTitle = sql<string | null>`${simRun.outputs}->>'title'`;
const runType = sql<string | null>`${simRun.outputs}->>'type_label'`;
/**
 * True when the result has something to draw: a load flow, or sites (a large load). A run with nothing
 * to draw (a price shock, a project delay) is not in the list (user request, 2026-12-10).
 */
const runMappable = sql<boolean>`(${simRun.outputs}->'load_flow' is not null and ${simRun.outputs}->'load_flow' <> 'null'::jsonb) or coalesce(jsonb_array_length(${simRun.outputs}->'sites'), 0) > 0`;

/** The scenario picker of the map: the newest engine runs that the map can draw. */
export async function listMapScenarios(): Promise<MapScenarioList> {
  const runs = await getDb()
    .select({
      runId: simRun.id,
      title: runTitle,
      typeLabel: runType,
      finishedAt: finished,
    })
    .from(simRun)
    .where(and(eq(simRun.kind, SCENARIO_RUN_KIND), eq(simRun.status, "succeeded"), runMappable))
    .orderBy(desc(finished))
    .limit(RUN_LIMIT);

  return mapScenarioListSchema.parse({
    items: runs.map((run) => ({
      runId: run.runId,
      title: run.title ?? "Scenario",
      typeLabel: run.typeLabel ?? "",
      finishedAt: run.finishedAt ? new Date(run.finishedAt).toISOString() : null,
    })),
  });
}

/** One run for the map. Null: no such run. */
export async function getMapScenario(runId: string): Promise<MapScenarioDetail | null> {
  const run = await getScenarioRun(runId);
  return run ? { run } : null;
}
