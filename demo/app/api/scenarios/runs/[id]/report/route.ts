// GET /api/scenarios/runs/<id>/report: the stored PDF report of a scenario run, or null.
// The demo makes no report: the snapshot has the reports that GRIDEYE made (demo/README.md).
// The PDF is at .../report/pdf.
import type { ScenarioReportState } from "@grideye/shared";
import { z } from "zod";
import { getReportMeta } from "@/lib/server/scenario-reports";
import { scenarioErrorResponse } from "@/lib/server/scenario-route";

async function runId(context: { params: Promise<{ id: string }> }) {
  return z.uuid().safeParse((await context.params).id);
}

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const id = await runId(context);
  if (!id.success) return Response.json({ error: "The run id is not valid." }, { status: 400 });
  try {
    const answer: ScenarioReportState = { report: await getReportMeta(id.data) };
    return Response.json(answer);
  } catch (error) {
    return scenarioErrorResponse("GET /api/scenarios/runs/<id>/report", error);
  }
}

