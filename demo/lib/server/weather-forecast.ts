// The extreme-weather forecast of the live map (`wx-forecast-v1`, docs/WEATHER_FORECAST.md), on the demo
// snapshot: the newest run that succeeded before the snapshot was taken. Model output, not a measurement.
import "server-only";
import { type WeatherMapResponse, weatherMapResponseSchema } from "@grideye/shared";
import { requireSnapshotJson } from "./snapshot";

export async function getWeatherForecast(): Promise<WeatherMapResponse> {
  return weatherMapResponseSchema.parse(
    await requireSnapshotJson<WeatherMapResponse>("weather-forecast.json"),
  );
}
