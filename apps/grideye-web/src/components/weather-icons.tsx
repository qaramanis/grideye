import { CloudRainWind, CloudSnow, Flame, Snowflake, ThermometerSnowflake, ThermometerSun, Waves, Wind, type LucideIcon } from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Map as MLMap } from "maplibre-gl";

/** One icon per hazard of the daily weather forecast (wx-forecast-v1). */
export const WX_ICON: Record<string, LucideIcon> = {
  storm: Wind, icing: Snowflake, cold: ThermometerSnowflake, heat: ThermometerSun, wildfire: Flame, snow: CloudSnow, rain: CloudRainWind, river_flood: Waves,
};
/** Colour = what the rules heatmap makes of it: pop-up, on the map, noise. */
export const WX_SHOW_COLOR: Record<string, string> = { popup: "#f05252", map: "#e3a33b", noise: "#8f9bb0" };

/** The hazard icon in a coloured disc, as an SVG data URL (white icon on the level colour). */
function iconSvg(kind: string, show: string): string {
  const Icon = WX_ICON[kind] ?? Wind;
  const inner = renderToStaticMarkup(<Icon color="#ffffff" strokeWidth={2.2} width={36} height={36} x={14} y={14} />);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><circle cx="32" cy="32" r="29" fill="${WX_SHOW_COLOR[show]}" stroke="#ffffff" stroke-width="3"/>${inner}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** Adds the images ``wx-<kind>-<show>`` to the map (8 hazards x 3 levels). Resolves when all are loaded. */
export async function addWeatherIcons(m: MLMap): Promise<void> {
  await Promise.all(Object.keys(WX_ICON).flatMap((kind) => Object.keys(WX_SHOW_COLOR).map((show) => new Promise<void>((done) => {
    const name = `wx-${kind}-${show}`;
    if (m.hasImage(name)) return done();
    const img = new Image(64, 64);
    img.onload = () => { if (!m.hasImage(name)) m.addImage(name, img, { pixelRatio: 2 }); done(); };
    img.onerror = () => done();
    img.src = iconSvg(kind, show);
  }))));
}

/** The hazard icon for lists and panels. */
export function WeatherIcon({ kind, className }: { kind: string; className?: string }) {
  const Icon = WX_ICON[kind] ?? Wind;
  return <Icon className={className ?? "h-3.5 w-3.5"} aria-label={kind.replace("_", " ")} />;
}
