// GET /api/outages/map (TASKS.md T3.9, outage-layer-v2): the outages (ENTSO-E, Elia Open Data) that are
// not cancelled and cover the time now, with a place on the map, grouped by plant, line or station.
// Read-only, no login in v1.
// `connection()` makes it run for each request: with Cache Components, a GET handler that reads no
// request data is prerendered at build time (guide "Route Handlers").
import { connection } from "next/server";
import { listMapOutages } from "@/lib/server/outages";

export async function GET() {
  await connection();
  try {
    return Response.json(await listMapOutages());
  } catch (error) {
    // One JSON log line (CLAUDE.md §9). The client gets only a general text.
    console.error(
      JSON.stringify({
        level: "error",
        service: "web",
        route: "GET /api/outages/map",
        msg: "the map outages failed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return Response.json({ error: "The outages are not available now." }, { status: 503 });
  }
}
