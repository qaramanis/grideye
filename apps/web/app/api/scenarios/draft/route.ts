// POST /api/scenarios/draft (TASKS.md T6.6): drafts of what-if scenarios for a request, an event, or the
// two together. Claude drafts first (`scenario-draft-v1`), the engine checks each draft, and the rule
// drafts are the fallback. A draft holds inputs only; POST /api/scenarios/run calculates it.
import { scenarioDraftBodySchema } from "@grideye/shared";
import { readBody, scenarioErrorResponse } from "@/lib/server/scenario-route";
import { draftScenariosWithClaude } from "@/lib/server/scenarios";

export async function POST(request: Request) {
  const body = await readBody(request, scenarioDraftBodySchema);
  if ("response" in body) return body.response;
  try {
    return Response.json(await draftScenariosWithClaude(body.data));
  } catch (error) {
    return scenarioErrorResponse("POST /api/scenarios/draft", error);
  }
}
