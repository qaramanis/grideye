// The stored scenario runs (TASKS.md T6.6, T7.15), on the demo snapshot. The demo has no engine: each
// run, its market model (`zonal-pypsa-v1`), its flow field (`flow-field-v2`) and its PDF report were
// calculated by the engine of GRIDEYE before the snapshot was taken (scripts/export-snapshot.mjs). The
// demo calculates nothing: it gives the stored answers, as apps/web gives them from `sim_run`.
import "server-only";
import type { ZonalResponse } from "@grideye/engine-client";
import {
  type MapFlowFieldAnswer,
  mapFlowFieldSchema,
  type ScenarioReportMeta,
  scenarioRunAnswerSchema,
} from "@grideye/shared";
import type { ScenarioRunAnswer } from "@/lib/queries/scenarios";
import { readSnapshotJson } from "./snapshot";

/** The engine did not accept the scenario (HTTP 422). The message says why, for the person. */
export class ScenarioRejectedError extends Error {
  override readonly name = "ScenarioRejectedError";
}

/** The engine is not available. The demo has none, so a request that needs it gets this error. */
export class EngineUnavailableError extends Error {
  override readonly name = "EngineUnavailableError";
}

/** The event of a request does not exist. */
export class EventNotFoundError extends Error {
  override readonly name = "EventNotFoundError";
}

export interface ZonalRunAnswer {
  status: "succeeded" | "running" | "failed" | "none";
  zonalRunId: string | null;
  error: string | null;
  result: ZonalResponse | null;
}

/** One file of `snapshot/runs/`: a run with the results that apps/web stores next to it. */
export interface RunSnapshot {
  run: ScenarioRunAnswer;
  zonal: ZonalRunAnswer;
  report: ScenarioReportMeta | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The file of one run. Null: the snapshot has no such run. */
export function readRunSnapshot(runId: string): Promise<RunSnapshot | null> {
  // The id names a file: only a uuid is read.
  if (!UUID.test(runId)) return Promise.resolve(null);
  return readSnapshotJson<RunSnapshot>(`runs/${runId.toLowerCase()}.json`);
}

/** One stored run. Null: no such run, or a file that this version cannot read. */
export async function getScenarioRun(runId: string): Promise<ScenarioRunAnswer | null> {
  const stored = await readRunSnapshot(runId);
  if (!stored) return null;
  const answer = scenarioRunAnswerSchema.safeParse(stored.run);
  return answer.success ? stored.run : null;
}

/** The market model of a stored run. `none` when the snapshot has none. */
export async function getZonalForRun(runId: string): Promise<ZonalRunAnswer> {
  const stored = await readRunSnapshot(runId);
  return stored?.zonal ?? { status: "none", zonalRunId: null, error: null, result: null };
}

/**
 * The flow of every line of the grid model for a stored run (`flow-field-v2`), for the live map. The
 * snapshot has it for each run with a load flow; else `reason` says why the map draws only the lines of
 * the stored run. Null: no such run.
 */
export async function getFlowFieldForRun(runId: string): Promise<MapFlowFieldAnswer | null> {
  const stored = await readRunSnapshot(runId);
  if (!stored) return null;
  const field = mapFlowFieldSchema.safeParse(
    await readSnapshotJson<unknown>(`flows/${runId.toLowerCase()}.json`),
  );
  if (field.success) return { field: field.data, reason: null };
  const hasLoadFlow = Boolean((stored.run.result as { load_flow?: unknown } | null)?.load_flow);
  return {
    field: null,
    reason: hasLoadFlow
      ? "The demo snapshot has no line flows for this run."
      : "This scenario type has no load flow.",
  };
}
