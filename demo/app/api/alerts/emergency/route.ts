// GET /api/alerts/emergency: the newest Emergency alerts (`alert-v1` severity 3) of active events, for
// the toast of the live map (user request, 2026-12-11). Read-only, no login in v1. `connection()` makes
// it run for each request: with Cache Components, a GET handler that reads no request data is
// prerendered at build time (guide "Route Handlers").
import { connection } from "next/server";
import { listEmergencyAlerts } from "@/lib/server/alerts";

export async function GET() {
  await connection();
  try {
    return Response.json(await listEmergencyAlerts());
  } catch (error) {
    // One JSON log line (CLAUDE.md §9). The client gets only a general text.
    console.error(
      JSON.stringify({
        level: "error",
        service: "web",
        route: "GET /api/alerts/emergency",
        msg: "the emergency alerts failed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return Response.json({ error: "The alerts are not available now." }, { status: 503 });
  }
}
