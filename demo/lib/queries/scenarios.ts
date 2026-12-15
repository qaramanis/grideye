// Query options of the stored scenario runs (TASKS.md T6.6, T7.13), on the demo snapshot. The demo
// drafts and runs no scenario (no engine). No data fetch in `useEffect` (CLAUDE.md §10).
// The engine payloads have the types of @grideye/engine-client (generated from the engine's OpenAPI
// file). Zod checks the part of each answer that GRIDEYE adds, and that the payload is model output.
// This module has no server-only and no client-only import.
import type { ScenarioRunResponse, ZonalResponse } from "@grideye/engine-client";
import { type ScenarioInputs, scenarioRunAnswerSchema } from "@grideye/shared";
import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { queryKeys } from "./keys";

/** One calculated scenario: answer of GET /api/scenarios/runs/<id>. */
export interface ScenarioRunAnswer {
  runId: string;
  finishedAt: string;
  inputs: ScenarioInputs;
  result: ScenarioRunResponse;
}

/** The API did not answer HTTP 2xx. The message is the text of the API, written for the person. */
export class ScenarioApiError extends Error {
  override readonly name = "ScenarioApiError";
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const errorBodySchema = z.object({ error: z.string() });

async function failure(response: Response): Promise<ScenarioApiError> {
  const body = errorBodySchema.safeParse(await response.json().catch(() => null));
  return new ScenarioApiError(
    body.success ? body.data.error : `The scenario builder answered HTTP ${response.status}.`,
    response.status,
  );
}

async function get(path: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(path, { signal });
  if (!response.ok) throw await failure(response);
  return response.json();
}

export const scenarioQueries = {
  run: (runId: string) =>
    queryOptions({
      queryKey: queryKeys.scenarios.run(runId),
      queryFn: async ({ signal }): Promise<ScenarioRunAnswer> => {
        const json = await get(`/api/scenarios/runs/${runId}`, signal);
        scenarioRunAnswerSchema.parse(json);
        return json as ScenarioRunAnswer;
      },
      staleTime: Number.POSITIVE_INFINITY,
    }),
  /**
   * The PyPSA zonal market model of one run: polled every 3 s while it runs. "none" is final: no
   * solve was started for the run, and only `scenarioApi.solveZonal` starts one.
   */
  zonal: (runId: string) =>
    queryOptions({
      queryKey: queryKeys.scenarios.zonal(runId),
      queryFn: async ({ signal }): Promise<ZonalRunAnswer> =>
        (await get(`/api/scenarios/runs/${runId}/zonal`, signal)) as ZonalRunAnswer,
      refetchInterval: (query) => (query.state.data?.status === "running" ? 3_000 : false),
    }),
};

/** GET /api/scenarios/runs/<id>/zonal (lib/server/scenarios.ts, runZonalForRun). */
export interface ZonalRunAnswer {
  status: "succeeded" | "running" | "failed" | "none";
  zonalRunId: string | null;
  error: string | null;
  result: ZonalResponse | null;
}
