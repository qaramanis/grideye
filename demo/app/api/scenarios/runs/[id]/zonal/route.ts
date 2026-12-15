// GET /api/scenarios/runs/<id>/zonal: the PyPSA zonal market model (zonal-pypsa-v1) of a stored
// scenario run, from the demo snapshot. The demo has no engine, so it does not start one (no POST).
import { z } from "zod";
import { scenarioErrorResponse } from "@/lib/server/scenario-route";
import { getZonalForRun } from "@/lib/server/scenarios";

async function runId(context: { params: Promise<{ id: string }> }) {
  return z.uuid().safeParse((await context.params).id);
}

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const id = await runId(context);
  if (!id.success) return Response.json({ error: "The run id is not valid." }, { status: 400 });
  try {
    return Response.json(await getZonalForRun(id.data));
  } catch (error) {
    return scenarioErrorResponse("GET /api/scenarios/runs/<id>/zonal", error);
  }
}

