// GET /api/weather/forecast (wx-forecast-v1, docs/WEATHER_FORECAST.md): the extreme-weather forecast of
// the newest worker run, for the map. Read-only, no login in v1. `connection()` makes it run for each
// request: with Cache Components, a GET handler that reads no request data is prerendered at build time
// (guide "Route Handlers").
import { connection } from "next/server";
import { getWeatherForecast } from "@/lib/server/weather-forecast";

export async function GET() {
  await connection();
  try {
    return Response.json(await getWeatherForecast());
  } catch (error) {
    // One JSON log line (CLAUDE.md §9). The client gets only a general text.
    console.error(
      JSON.stringify({
        level: "error",
        service: "web",
        route: "GET /api/weather/forecast",
        msg: "the weather forecast failed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return Response.json({ error: "The weather forecast is not available now." }, { status: 503 });
  }
}
