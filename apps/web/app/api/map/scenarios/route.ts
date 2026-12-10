// GET /api/map/scenarios (TASKS.md T7.15): the scenario picker of the live map. The demo stories come
// first, then the newest engine runs. A story with no run gets its engine run here (once).
import { scenarioErrorResponse } from "@/lib/server/scenario-route";
import { listMapScenarios } from "@/lib/server/map-scenarios";

export async function GET() {
  try {
    return Response.json(await listMapScenarios());
  } catch (error) {
    return scenarioErrorResponse("GET /api/map/scenarios", error);
  }
}
