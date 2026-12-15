// Query of the stored PDF report of a scenario run (scenario-report-v1). The demo makes no report, so
// there is no mutation. No data fetch in `useEffect` (CLAUDE.md §10).
// This module has no server-only and no client-only import.
import { type ScenarioReportState, scenarioReportStateSchema } from "@grideye/shared";
import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { queryKeys } from "./keys";
import { ScenarioApiError } from "./scenarios";

const errorBodySchema = z.object({ error: z.string() });

async function call(path: string, init: RequestInit): Promise<ScenarioReportState> {
  const response = await fetch(path, init);
  if (!response.ok) {
    const body = errorBodySchema.safeParse(await response.json().catch(() => null));
    throw new ScenarioApiError(
      body.success ? body.data.error : `The report answered HTTP ${response.status}.`,
      response.status,
    );
  }
  return scenarioReportStateSchema.parse(await response.json());
}

const reportPath = (runId: string) => `/api/scenarios/runs/${runId}/report`;

export const scenarioReportQueries = {
  /** The stored report of one run, or null. */
  report: (runId: string) =>
    queryOptions({
      queryKey: queryKeys.scenarios.report(runId),
      queryFn: ({ signal }) => call(reportPath(runId), { signal }),
      staleTime: Number.POSITIVE_INFINITY,
    }),
};
