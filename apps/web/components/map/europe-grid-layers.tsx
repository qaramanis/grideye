"use client";

// The Central Europe grid around Belgium (grid-layers-v1) and the event radius circles on the map.
// The grid is static GeoJSON in public/grid, built by scripts/build-grid-layers.mjs from the PyPSA-Eur
// OSM network (grid-osm-v1, ODbL) and the powerplantmatching fleet (fleet-ppm-v1). Belgium itself
// stays on the Belgium layers (Elia data), so these layers skip it, except the lines across the border.
// Same look as the Belgium layers: 380 kV #1660ca, 220 kV #3d7bd9, HVDC #694daf dashed, white nodes.
import type { MapEvent } from "@grideye/shared";
import { useMemo } from "react";
import { Layer, Source } from "react-map-gl/maplibre";
import type { LayerToggles } from "./belgium-grid-layers";

export const EUROPE_GRID_ATTRIBUTION =
  "Grid: © OpenStreetMap contributors (ODbL), PyPSA-Eur · Plants: powerplantmatching";

/** Fuel colours of the plants, the palette of the Belgium plant markers. */
export const EUROPE_FUEL_COLORS: Record<string, string> = {
  nuclear: "#6d28d9",
  wind_offshore: "#0284c7",
  hydro: "#1d4ed8",
  gas: "#c2410c",
  coal: "#475569",
  oil: "#78716c",
  biomass: "#15803d",
  storage: "#0d9488",
};

export const EUROPE_FUEL_LABELS: Record<string, string> = {
  nuclear: "Nuclear",
  wind_offshore: "Offshore wind",
  hydro: "Hydro",
  gas: "Gas",
  coal: "Coal / lignite",
  oil: "Oil",
  biomass: "Biomass",
  storage: "Pumped storage",
};

const FUEL_EXPR = [
  "match",
  ["get", "fuel"],
  ...Object.entries(EUROPE_FUEL_COLORS).flat(),
  "#7b8491",
] as unknown as string;

/** The ids of the layers that answer a click (map-view.tsx). */
export const EUROPE_LAYER_IDS = {
  lines380: "eu-lines-380",
  lines220: "eu-lines-220",
  hvdc: "eu-hvdc",
  substations: "eu-substations",
  plants: "eu-plants",
  projects: "eu-projects",
} as const;

export function EuropeGridLayers({ toggles, dimmed }: { toggles: LayerToggles; dimmed: boolean }) {
  const grid = toggles.europeGrid ? "visible" : "none";
  return (
    <>
      <Source id="eu-projects-src" type="geojson" data="/grid/projects.geojson">
        <Layer
          id={EUROPE_LAYER_IDS.projects}
          type="line"
          // TYNDP projects are straight lines between their end points: only shown close up.
          minzoom={7}
          layout={{
            "line-cap": "butt",
            visibility: toggles.europeGrid && toggles.inactiveLines ? "visible" : "none",
          }}
          paint={{
            "line-color": "#7b8491",
            "line-width": ["interpolate", ["linear"], ["zoom"], 4, 1, 9, 2.2],
            "line-dasharray": [2.2, 2.2],
            "line-opacity": 0.35,
          }}
        />
      </Source>

      <Source id="eu-lines-src" type="geojson" data="/grid/lines.geojson">
        <Layer
          id={EUROPE_LAYER_IDS.lines220}
          type="line"
          filter={["==", ["get", "kv"], 220]}
          layout={{ "line-cap": "round", "line-join": "round", visibility: grid }}
          paint={{
            "line-color": "#3d7bd9",
            "line-width": ["interpolate", ["linear"], ["zoom"], 4, 0.6, 8, 1.4, 11, 2.2],
            "line-opacity": dimmed ? 0.15 : 0.32,
          }}
        />
        <Layer
          id={EUROPE_LAYER_IDS.lines380}
          type="line"
          filter={["!=", ["get", "kv"], 220]}
          layout={{ "line-cap": "round", "line-join": "round", visibility: grid }}
          paint={{
            "line-color": "#1660ca",
            "line-width": ["interpolate", ["linear"], ["zoom"], 4, 0.9, 8, 2, 11, 3.2],
            "line-opacity": dimmed ? 0.2 : 0.42,
          }}
        />
      </Source>

      <Source id="eu-hvdc-src" type="geojson" data="/grid/hvdc.geojson">
        <Layer
          id={EUROPE_LAYER_IDS.hvdc}
          type="line"
          layout={{ "line-cap": "butt", "line-join": "round", visibility: grid }}
          paint={{
            "line-color": "#694daf",
            "line-width": ["interpolate", ["linear"], ["zoom"], 4, 1.4, 8, 2.5, 11, 3.6],
            "line-dasharray": [4, 2, 1, 2],
            "line-opacity": 0.55,
          }}
        />
      </Source>

      <Source id="eu-substations-src" type="geojson" data="/grid/substations.geojson">
        <Layer
          id={EUROPE_LAYER_IDS.substations}
          type="circle"
          minzoom={6.5}
          layout={{ visibility: toggles.europeGrid && toggles.substations ? "visible" : "none" }}
          paint={{
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 6.5, 1.6, 9, 2.8, 11, 4.4],
            "circle-color": "#ffffff",
            "circle-stroke-color": "#131b27",
            "circle-opacity": 0.6,
            "circle-stroke-opacity": 0.4,
            "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 6.5, 0.8, 9, 1.4],
          }}
        />
      </Source>

      <Source id="eu-plants-src" type="geojson" data="/grid/plants.geojson">
        <Layer
          id={EUROPE_LAYER_IDS.plants}
          type="circle"
          layout={{ visibility: toggles.plants ? "visible" : "none" }}
          paint={{
            "circle-radius": [
              "interpolate",
              ["linear"],
              ["get", "mw"],
              100,
              2.5,
              1000,
              4.5,
              4000,
              8,
            ],
            "circle-color": FUEL_EXPR,
            "circle-opacity": dimmed ? 0.25 : 0.5,
            "circle-stroke-opacity": 0.5,
            "circle-stroke-color": "#ffffff",
            "circle-stroke-width": 1,
          }}
        />
      </Source>
    </>
  );
}

// ─── Event radius circles ──────────────────────────────────────────────────────────────────────────
// Each active event with a point is a circle on the ground. Its radius says how precise the place is
// (a named site is small, a country is wide). Its colour is the action level of the event list:
// Act now (level 3) red, Prepare (level 2) orange, the rest grey. Not a probability (CLAUDE.md §11).

/** Radius in km for each place precision of an event (event-radius-v1). */
export const EVENT_RADIUS_KM: Record<MapEvent["point"]["precision"], number> = {
  exact: 3,
  street: 2,
  city: 10,
  region: 40,
  country: 120,
};

export const EVENT_LEVEL_COLORS = {
  act_now: "#d92d20",
  prepare: "#d9680b",
  other: "#7b8491",
} as const;

export function eventLevel(
  item: Pick<MapEvent, "status" | "relevance">,
): keyof typeof EVENT_LEVEL_COLORS {
  if (item.status !== "active" || item.relevance === null || item.relevance < 2) return "other";
  return item.relevance >= 3 ? "act_now" : "prepare";
}

const LEVEL_LABEL = { act_now: "Act now", prepare: "Prepare", other: "Context" } as const;

function circle(lon: number, lat: number, km: number, steps = 64): [number, number][] {
  const out: [number, number][] = [];
  const dLat = km / 110.574;
  const dLon = km / (111.32 * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * 2 * Math.PI;
    out.push([lon + dLon * Math.cos(a), lat + dLat * Math.sin(a)]);
  }
  return out;
}

export const EVENT_LAYER_IDS = { fill: "ev-radius-fill", dot: "ev-dot" } as const;

export function EventRadiusLayers({ events, visible }: { events: MapEvent[]; visible: boolean }) {
  const data = useMemo(() => {
    // Wide circles first, so a precise event is drawn above a vague one.
    const sorted = [...events].sort(
      (a, b) => EVENT_RADIUS_KM[b.point.precision] - EVENT_RADIUS_KM[a.point.precision],
    );
    const props = (e: MapEvent) => {
      const level = eventLevel(e);
      return {
        id: e.id,
        level,
        levelLabel: LEVEL_LABEL[level],
        color: EVENT_LEVEL_COLORS[level],
        title: e.headline ?? e.title,
        place: e.point.name ?? e.placeName ?? e.country ?? "",
        precision: e.point.precision,
        radiusKm: EVENT_RADIUS_KM[e.point.precision],
        evidence: e.evidenceStatus,
        sources: e.sourceCount,
        outlet: e.sources[0]?.outlet ?? null,
      };
    };
    return {
      areas: {
        type: "FeatureCollection" as const,
        features: sorted.map((e) => ({
          type: "Feature" as const,
          geometry: {
            type: "Polygon" as const,
            coordinates: [
              circle(e.point.longitude, e.point.latitude, EVENT_RADIUS_KM[e.point.precision]),
            ],
          },
          properties: props(e),
        })),
      },
      dots: {
        type: "FeatureCollection" as const,
        features: sorted.map((e) => ({
          type: "Feature" as const,
          geometry: { type: "Point" as const, coordinates: [e.point.longitude, e.point.latitude] },
          properties: props(e),
        })),
      },
    };
  }, [events]);

  const visibility = visible ? "visible" : "none";
  return (
    <>
      <Source id="ev-radius-src" type="geojson" data={data.areas}>
        <Layer
          id={EVENT_LAYER_IDS.fill}
          type="fill"
          layout={{ visibility }}
          paint={{
            "fill-color": ["get", "color"],
            "fill-opacity": ["match", ["get", "precision"], "country", 0.03, "region", 0.05, 0.08],
          }}
        />
        <Layer
          id="ev-radius-line"
          type="line"
          layout={{ visibility }}
          paint={{
            "line-color": ["get", "color"],
            "line-width": 1.2,
            "line-opacity": 0.5,
            "line-dasharray": [3, 2],
          }}
        />
      </Source>
      <Source id="ev-dot-src" type="geojson" data={data.dots}>
        <Layer
          id={EVENT_LAYER_IDS.dot}
          type="circle"
          layout={{ visibility }}
          paint={{
            "circle-radius": ["match", ["get", "level"], "act_now", 5, "prepare", 4.2, 3.4],
            "circle-color": ["get", "color"],
            "circle-stroke-color": "#ffffff",
            "circle-stroke-width": 1.5,
          }}
        />
      </Source>
    </>
  );
}
