// Shared parts of the scenario route handlers (TASKS.md T6.6): read a JSON body with a Zod schema, and
// turn an error of `lib/server/scenarios.ts` into an HTTP answer. No login in v1.
import "server-only";
import type { z } from "zod";
import { EngineUnavailableError, EventNotFoundError, ScenarioRejectedError } from "./scenarios";

/** The body of the request, or the HTTP 400 answer when it is not valid. */
export async function readBody<T extends z.ZodType>(
  request: Request,
  schema: T,
): Promise<{ data: z.infer<T> } | { response: Response }> {
  const json: unknown = await request.json().catch(() => null);
  const body = schema.safeParse(json);
  if (!body.success) {
    return {
      response: Response.json(
        { error: body.error.issues[0]?.message ?? "The request is not valid." },
        { status: 400 },
      ),
    };
  }
  return { data: body.data };
}

/** The HTTP answer for an error of a scenario request. `route` is for the log line. */
export function scenarioErrorResponse(route: string, error: unknown): Response {
  if (error instanceof ScenarioRejectedError) {
    // The message is about the inputs of the person (an unknown line, a value out of range).
    return Response.json({ error: error.message }, { status: 422 });
  }
  if (error instanceof EventNotFoundError) {
    return Response.json({ error: "The event does not exist." }, { status: 404 });
  }
  // One JSON log line (CLAUDE.md §9). The client gets only a general text.
  console.error(
    JSON.stringify({
      level: "error",
      service: "web",
      route,
      msg: "the scenario request failed",
      error: error instanceof Error ? error.message : String(error),
    }),
  );
  if (error instanceof EngineUnavailableError) {
    return Response.json({ error: "The engine is not available now." }, { status: 503 });
  }
  return Response.json({ error: "The scenario builder is not available now." }, { status: 503 });
}
