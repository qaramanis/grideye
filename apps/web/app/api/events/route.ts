// GET /api/events (TASKS.md T7.2): the event list for the client components. Read-only, no login in v1.
// It reads the request, so it runs for each request (route handlers, "With Cache Components").
import { eventListQuerySchema } from "@grideye/shared";
import { InvalidCursorError, listEvents } from "@/lib/server/events";

export async function GET(request: Request) {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const query = eventListQuerySchema.safeParse(params);
  if (!query.success) {
    return Response.json({ error: "The query is not valid." }, { status: 400 });
  }
  try {
    return Response.json(await listEvents(query.data));
  } catch (error) {
    if (error instanceof InvalidCursorError) {
      return Response.json({ error: "The cursor is not valid." }, { status: 400 });
    }
    // One JSON log line (CLAUDE.md §9). The message of a database error can hold no secret, but the
    // client gets only a general text.
    console.error(
      JSON.stringify({
        level: "error",
        service: "web",
        route: "GET /api/events",
        msg: "the event list failed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return Response.json({ error: "The events are not available now." }, { status: 503 });
  }
}
