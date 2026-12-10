"use client";

// The grid of Belgium on the live map (map-style-v2, palette.ts): the Elia 380 kV and 220 kV lines and
// the HVDC links (GridKit extract, `/api/grid/belgium`), the 150 kV and 70 kV lines and the substations
// of OpenStreetMap (OpenInfraMap tiles, only inside Belgium), the plants as squares, and the marks of a
// scenario result. This file also has the camera moves and the panel of a clicked asset.
import { X } from "lucide-react";
import type { ExpressionSpecification } from "maplibre-gl";
import { type ReactNode, useEffect, useMemo } from "react";
import Link from "next/link";
import { Layer, Marker, Source, useMap } from "react-map-gl/maplibre";
import {
  type ScenarioLine,
  type SimNewsPin,
  type SimStage,
  type SimulationScenario,
  stagePinSeverity,
} from "./attack-simulation";
import { BELGIUM_AREA } from "./belgium-area";
import { BELGIUM_BOUNDS, CENTRAL_EUROPE_BOUNDS, ELIA_GROUP_BOUNDS } from "./config";
import { mapMemory } from "./map-memory";
import { SLOT } from "./layer-order";
import { plantLayerIds, plantLayers } from "./map-symbols";
import { DASH, LINE_WIDTH, mapPalette, NODE_RADIUS, NODE_STROKE } from "./palette";

type GeoLineFeature = {
  type: "Feature";
  id?: string | number;
  geometry: { type: "LineString"; coordinates: [number, number][] };
  properties: Record<string, unknown> | null;
};

type GeoPointFeature = {
  type: "Feature";
  id?: string | number;
  geometry: { type: "Point"; coordinates: [number, number] };
  properties: Record<string, unknown> | null;
};

type GeoPolygonFeature = {
  type: "Feature";
  id?: string | number;
  geometry: { type: "Polygon"; coordinates: [number, number][][] };
  properties: Record<string, unknown> | null;
};

export type BelgiumPlant = {
  id: string;
  name: string;
  fuel:
    "Nuclear" | "Offshore Wind" | "Wind" | "Hydro" | "Gas" | "Solar" | "Biomass" | "BESS" | "Other";
  capacity_mw: number;
  status: "active" | "under_construction" | "decommissioning";
  lat: number;
  lon: number;
  operator: string;
  grid_level: string;
};

export type BelgiumGridData = {
  dataset: string;
  license: string;
  attribution: string;
  as_of: string;
  summary: {
    active_lines: number;
    inactive_lines: number;
    hvdc_links: number;
    substations: number;
    elia_ods121_nodes: number;
    plants: number;
    active_plants: number;
    offshore_wind_mw: number;
    nuclear_active_mw: number;
    total_plant_mw: number;
    dso_operators: number;
  };
  lines: { type: "FeatureCollection"; features: GeoLineFeature[] };
  substations: { type: "FeatureCollection"; features: GeoPointFeature[] };
  dsoZones: { type: "FeatureCollection"; features: GeoPolygonFeature[] };
  plants: BelgiumPlant[];
};

/**
 * The layers that a person can turn on and off in the legend (map-legend.tsx). The 380 kV and 220 kV
 * lines and the HVDC links of Elia Group have no switch: they are the subject of the map.
 */
export type LayerToggles = {
  /** The 220-380 kV lines, nodes and plants of the other operators (europe-grid-layers.tsx). */
  partnerGrid: boolean;
  /** The 150 kV and 70 kV lines of Belgium, and their substations close up. */
  lowerVoltage: boolean;
  plants: boolean;
  substations: boolean;
  /** Lines that are planned or in construction (Belgium, and the TYNDP projects). */
  planned: boolean;
  /** The active events (europe-grid-layers.tsx, event-radius-v2). */
  events: boolean;
  /** The extreme-weather forecast (weather-layers.tsx, wx-forecast-v1). */
  weather: boolean;
  /** The ENTSO-E outages of plants and lines (outage-layers.tsx, outage-layer-v1). */
  outages: boolean;
};

/** The ids of the Belgium layers that answer a click (map-view.tsx). */
export const BELGIUM_LAYER_IDS = {
  lines380: "be-lines-380",
  lines220: "be-lines-220",
  planned: "be-lines-planned",
  result: "be-lines-result",
  substations: "be-substations",
  minor150: "be-minor-150",
  minor70: "be-minor-70",
  minorNodes: "be-minor-nodes",
} as const;
const PLANT_PREFIX = "be-plants";
export const BELGIUM_PLANT_LAYER_IDS = plantLayerIds(PLANT_PREFIX);

export type CameraTarget = {
  kind: "belgium" | "elia_group" | "central_europe" | "incident" | "pin";
  seq: number;
  lon?: number;
  lat?: number;
  zoom?: number;
};

/** What the panel shows for a clicked mark of the map. */
export type InspectedAsset = {
  /** What the mark is, in a few words: "Substation", "Plant · Gas", "Event · Act now". */
  kind: string;
  name: string;
  /** A short text under the name: the summary of an event. */
  text?: string;
  /** Name and value rows. */
  facts: { label: string; value: ReactNode }[];
  /** Where the data comes from. It says so when the data is a model output or a snapshot. */
  source: string;
  /** The level of an event, a forecast, a forced outage or a scenario: a red or orange dot. */
  level?: "critical" | "warning";
  /** The next steps for the item. */
  actions?: { label: string; href: string }[];
  /** The event of the panel: the map shows its area (europe-grid-layers.tsx). */
  eventId?: string;
};

/** The status of a plant in words. */
export function plantStatusLabel(status: BelgiumPlant["status"] | string): string {
  if (status === "under_construction") return "In construction";
  if (status === "decommissioning") return "Being closed";
  return "In operation";
}

/** Smoothly zooms MapLibre camera to Belgium, Elia Group, active scenario region, or a specific pin. */
export function MapCameraController({
  cameraTarget,
  scenario,
  hasDrawer,
}: {
  cameraTarget: CameraTarget | null;
  scenario: SimulationScenario | null;
  hasDrawer: boolean;
}) {
  const { current } = useMap();
  const zoomCenter = scenario?.target.zoomCenter ?? null;
  const zoomLevel = scenario?.target.zoomLevel ?? null;

  useEffect(() => {
    // Each target moves the camera one time. A new map (after a visit to another page) keeps its
    // saved view, and moves only for a target that another page set while the map was away.
    if (!cameraTarget || cameraTarget.seq === mapMemory.appliedCameraSeq) return;
    const map = current?.getMap();
    if (!map) return;
    // The scenario can still load: the move waits for it.
    if (cameraTarget.kind === "incident" && (!zoomCenter || zoomLevel === null)) return;
    mapMemory.appliedCameraSeq = cameraTarget.seq;

    const rightPad = hasDrawer ? 336 : 32;
    const bottomPad = hasDrawer ? 128 : 36;
    // The legend is in the bottom left corner when no scenario runs (not on a phone). Belgium is at
    // the west edge of the two wide views, so they keep the width of the legend free.
    const legendPad = !hasDrawer && map.getContainer().clientWidth >= 640 ? 280 : 32;
    if (cameraTarget.kind === "belgium") {
      map.fitBounds([BELGIUM_BOUNDS[0], BELGIUM_BOUNDS[1], BELGIUM_BOUNDS[2], BELGIUM_BOUNDS[3]], {
        padding: { top: 72, bottom: bottomPad, left: 32, right: rightPad },
        duration: 900,
      });
    } else if (cameraTarget.kind === "elia_group") {
      map.fitBounds(
        [ELIA_GROUP_BOUNDS[0], ELIA_GROUP_BOUNDS[1], ELIA_GROUP_BOUNDS[2], ELIA_GROUP_BOUNDS[3]],
        {
          padding: { top: 72, bottom: bottomPad, left: legendPad, right: rightPad },
          duration: 900,
        },
      );
    } else if (cameraTarget.kind === "central_europe") {
      map.fitBounds(
        [
          CENTRAL_EUROPE_BOUNDS[0],
          CENTRAL_EUROPE_BOUNDS[1],
          CENTRAL_EUROPE_BOUNDS[2],
          CENTRAL_EUROPE_BOUNDS[3],
        ],
        {
          padding: { top: 72, bottom: bottomPad, left: legendPad, right: rightPad },
          duration: 900,
        },
      );
    } else if (cameraTarget.kind === "incident" && zoomCenter && zoomLevel !== null) {
      map.flyTo({
        center: zoomCenter,
        zoom: zoomLevel,
        padding: { top: 72, bottom: bottomPad, left: 32, right: rightPad },
        duration: 1200,
        essential: true,
      });
    } else if (
      cameraTarget.kind === "pin" &&
      cameraTarget.lon != null &&
      cameraTarget.lat != null
    ) {
      map.flyTo({
        center: [cameraTarget.lon, cameraTarget.lat],
        zoom: cameraTarget.zoom ?? 11.8,
        padding: { top: 72, bottom: bottomPad, left: 32, right: rightPad },
        duration: 750,
        essential: true,
      });
    }
  }, [cameraTarget, current, hasDrawer, zoomCenter, zoomLevel]);

  return null;
}

/**
 * The panel of a clicked mark: what it is, its name, its facts as rows, and the source of the data.
 * Plain text, no badges. map-shell.tsx puts it in the bottom left corner, next to the legend.
 */
export function AssetInspectorCard({
  asset,
  onClose,
}: {
  asset: InspectedAsset | null;
  onClose: () => void;
}) {
  if (!asset) return null;
  return (
    <section
      aria-label={asset.name}
      className="pointer-events-auto max-h-[calc(100cqh-5.5rem)] w-[304px] max-w-full overflow-y-auto rounded-lg border border-border-strong bg-card p-3.5 text-card-foreground shadow-sm"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {asset.level ? (
              <span
                aria-hidden="true"
                className={`size-2 shrink-0 rounded-full ${asset.level === "critical" ? "bg-critical" : "bg-warning"}`}
              />
            ) : null}
            <span>{asset.kind}</span>
          </div>
          <h2 className="mt-0.5 line-clamp-3 text-sm leading-snug font-semibold text-pretty text-foreground">
            {asset.name}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="-mt-1 -mr-1 cursor-pointer rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          aria-label="Close"
        >
          <X className="size-3.5" />
        </button>
      </div>

      {asset.text ? (
        <p className="mt-1.5 line-clamp-4 text-xs leading-relaxed text-pretty text-foreground-soft">
          {asset.text}
        </p>
      ) : null}

      {asset.facts.length > 0 ? (
        <dl className="mt-2.5 divide-y divide-border border-y border-border text-xs">
          {asset.facts.map((fact) => (
            <div key={fact.label} className="flex justify-between gap-4 py-1.5">
              <dt className="shrink-0 text-muted-foreground">{fact.label}</dt>
              <dd className="min-w-0 text-right text-foreground tabular-nums">{fact.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      <p className="mt-2 text-[11px] leading-snug text-muted-foreground">{asset.source}</p>

      {asset.actions && asset.actions.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
          {asset.actions.map((action) => (
            <Link
              key={action.href}
              href={action.href}
              prefetch={false}
              className="text-xs font-medium text-primary hover:text-primary-hover hover:underline"
            >
              {action.label}
            </Link>
          ))}
        </div>
      ) : null}
    </section>
  );
}

export function BelgiumGridLayers({
  grid,
  toggles,
  scenario,
  simStage,
  simPins,
  selectedPinId,
  onInspectAsset,
}: {
  grid: BelgiumGridData | undefined;
  toggles: LayerToggles;
  scenario: SimulationScenario | null;
  simStage: SimStage;
  simPins: SimNewsPin[];
  selectedPinId: string | null;
  onInspectAsset: (asset: InspectedAsset) => void;
}) {
  const color = useMemo(() => mapPalette(), []);
  const target = scenario?.target ?? null;
  // A scenario result is on the map: the grid goes to the light blue, so that the result stands out.
  const behind = simStage >= 2;
  const gridColor = behind ? color.gridMinor : color.grid;

  // The state of each line from the engine result (map-scenario-v1): stage 2 marks every line of the
  // result as a line to watch; stages 3 and 4 show the risk case (the engine has no state after an
  // action, so stage 4 keeps the risk case).
  const styledLines = useMemo<{
    type: "FeatureCollection";
    features: GeoLineFeature[];
  } | null>(() => {
    if (!grid) return null;
    const ids = (lines: ScenarioLine[] | undefined) =>
      new Set((lines ?? []).map((line) => line.id));
    const tripped = ids(scenario?.trippedLines);
    const stressed = ids(scenario?.stressedLines);
    const overloaded = ids(scenario?.overloadedLines);

    const features: GeoLineFeature[] = [];
    for (const f of grid.lines.features) {
      const p = f.properties ?? {};
      const id = Number(p.id);
      // A line in construction is a planned line. Every other line is part of the grid: the outage
      // layer (ENTSO-E) says which lines are out, not this static list. The HVDC links are drawn by
      // the Europe layers (one source for all links), so a link is here only in a scenario result.
      let visualState =
        p.base_status === "under_construction"
          ? "planned"
          : p.kind === "hvdc"
            ? "hvdc"
            : p.kind === "ac_380"
              ? "380"
              : "220";

      if (simStage === 2 && (tripped.has(id) || overloaded.has(id) || stressed.has(id))) {
        visualState = "stressed";
      } else if (simStage >= 3) {
        if (tripped.has(id)) visualState = "tripped";
        else if (overloaded.has(id)) visualState = "overloaded";
        else if (stressed.has(id)) visualState = "stressed";
      }

      if (visualState === "hvdc") continue;
      if (visualState === "planned" && !toggles.planned) continue;
      features.push({ ...f, properties: { ...p, visual_state: visualState } });
    }
    return { type: "FeatureCollection", features };
  }, [grid, toggles.planned, simStage, scenario]);

  const plants = useMemo<{ type: "FeatureCollection"; features: GeoPointFeature[] } | null>(() => {
    if (!grid) return null;
    return {
      type: "FeatureCollection",
      features: grid.plants.map((plant) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [plant.lon, plant.lat] },
        properties: {
          id: plant.id,
          name: plant.name,
          fuel: plant.fuel,
          mw: plant.capacity_mw,
          status: plant.status,
          operator: plant.operator,
          gridLevel: plant.grid_level,
          tone: plant.status === "active" ? "group" : "idle",
        },
      })),
    };
  }, [grid]);

  const pinSev = stagePinSeverity(simStage);

  const simPinsGeoJson = useMemo<{
    type: "FeatureCollection";
    features: GeoPointFeature[];
  } | null>(() => {
    if (simPins.length === 0) return null;
    return {
      type: "FeatureCollection",
      features: simPins.map((pin) => ({
        type: "Feature",
        id: pin.index,
        geometry: { type: "Point", coordinates: [pin.lon, pin.lat] },
        properties: {
          id: pin.id,
          index: pin.index,
          sourceType: pin.sourceType,
          evidenceStatus: pin.evidenceStatus,
          selected: pin.id === selectedPinId ? 1 : 0,
        },
      })),
    };
  }, [simPins, selectedPinId]);

  const selectedPin = useMemo(
    () => simPins.find((p) => p.id === selectedPinId) ?? null,
    [simPins, selectedPinId],
  );

  // The labels of the first line out and of the most loaded new overload (the list is sorted).
  const outLine = scenario?.trippedLines[0] ?? null;
  const hotLine = scenario?.overloadedLines[0] ?? null;

  const pinColor =
    pinSev === "red"
      ? color.critical
      : pinSev === "orange"
        ? color.warning
        : pinSev === "resolved"
          ? color.balanced
          : color.grid;

  const lower = toggles.lowerVoltage && !behind ? "visible" : "none";
  const inBelgium: ExpressionSpecification = ["within", BELGIUM_AREA];
  const inUse: ExpressionSpecification = [
    "all",
    ["!=", ["get", "construction"], true],
    ["!=", ["get", "disused"], true],
  ];
  const kv: ExpressionSpecification = ["coalesce", ["get", "voltage"], 0];
  const state = (...states: string[]): ExpressionSpecification => [
    "in",
    ["get", "visual_state"],
    ["literal", states],
  ];

  return (
    <>
      {/* 1. The 150 kV and 70 kV lines of Belgium (OpenStreetMap, OpenInfraMap tiles). The tiles hold
          the lines of every country, so the Belgium area is the filter. Hidden behind a scenario result. */}
      <Source
        id="oim-power"
        type="vector"
        tiles={["https://openinframap.org/map/power/{z}/{x}/{y}.pbf"]}
        maxzoom={17}
      >
        <Layer
          id={BELGIUM_LAYER_IDS.minor70}
          source-layer="power_line"
          type="line"
          beforeId={SLOT.minor}
          minzoom={8.5}
          filter={["all", inUse, [">=", kv, 50], ["<", kv, 110], inBelgium]}
          layout={{ visibility: lower, "line-cap": "round", "line-join": "round" }}
          paint={{ "line-color": color.gridMinor, "line-width": LINE_WIDTH.minor70 }}
        />
        <Layer
          id={BELGIUM_LAYER_IDS.minor150}
          source-layer="power_line"
          type="line"
          beforeId={SLOT.minor}
          minzoom={7}
          filter={["all", inUse, [">=", kv, 110], ["<", kv, 200], inBelgium]}
          layout={{ visibility: lower, "line-cap": "round", "line-join": "round" }}
          paint={{ "line-color": color.gridMinor, "line-width": LINE_WIDTH.minor150 }}
        />
        <Layer
          id={BELGIUM_LAYER_IDS.minorNodes}
          source-layer="power_substation_point"
          type="circle"
          beforeId={SLOT.nodes}
          minzoom={9.5}
          filter={["all", inUse, inBelgium]}
          layout={{
            visibility: toggles.lowerVoltage && toggles.substations && !behind ? "visible" : "none",
          }}
          paint={{
            "circle-radius": NODE_RADIUS.minor,
            "circle-color": color.card,
            "circle-stroke-color": color.gridMinor,
            "circle-stroke-width": NODE_STROKE.minor,
          }}
        />
      </Source>

      {/* 2. The Elia 380 kV and 220 kV lines, and the lines of a scenario result */}
      {styledLines ? (
        <Source id="belgium-elia-grid" type="geojson" data={styledLines}>
          <Layer
            id={BELGIUM_LAYER_IDS.planned}
            type="line"
            beforeId={SLOT.partner}
            filter={state("planned")}
            layout={{ "line-cap": "butt", "line-join": "round" }}
            paint={{
              "line-color": color.partner,
              "line-width": LINE_WIDTH.grid220,
              "line-dasharray": DASH.planned,
            }}
          />
          <Layer
            id="be-lines-casing"
            type="line"
            beforeId={SLOT.grid}
            filter={state("380", "220", "stressed", "tripped", "overloaded")}
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={{ "line-color": color.card, "line-width": LINE_WIDTH.casing }}
          />
          <Layer
            id={BELGIUM_LAYER_IDS.lines220}
            type="line"
            beforeId={SLOT.grid}
            filter={state("220")}
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={{ "line-color": gridColor, "line-width": LINE_WIDTH.grid220 }}
          />
          <Layer
            id={BELGIUM_LAYER_IDS.lines380}
            type="line"
            beforeId={SLOT.grid}
            filter={state("380")}
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={{ "line-color": gridColor, "line-width": LINE_WIDTH.grid380 }}
          />

          {/* A scenario result: a line to watch (orange), a new overload (red), a line out (red, dashed) */}
          <Layer
            id={BELGIUM_LAYER_IDS.result}
            type="line"
            beforeId={SLOT.grid}
            filter={state("stressed", "overloaded")}
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={{
              "line-color": [
                "match",
                ["get", "visual_state"],
                "stressed",
                color.warning,
                color.critical,
              ],
              "line-width": 4.5,
            }}
          />
          <Layer
            id="be-lines-tripped"
            type="line"
            beforeId={SLOT.grid}
            filter={state("tripped")}
            layout={{ "line-cap": "butt", "line-join": "round" }}
            paint={{
              "line-color": color.critical,
              "line-width": 4.5,
              "line-dasharray": [1.4, 1.2],
            }}
          />
        </Source>
      ) : null}

      {/* 3. The Elia substations: hollow dots on the lines. The asset of a scenario is filled. */}
      {grid ? (
        <Source id="belgium-substations" type="geojson" data={grid.substations}>
          <Layer
            id={BELGIUM_LAYER_IDS.substations}
            type="circle"
            beforeId={SLOT.nodes}
            minzoom={6.5}
            layout={{ visibility: toggles.substations ? "visible" : "none" }}
            paint={{
              "circle-radius": NODE_RADIUS.grid,
              "circle-color": [
                "case",
                ["==", ["get", "id"], target?.substationId ?? -1],
                simStage === 3 ? color.critical : simStage === 2 ? color.warning : color.grid,
                color.card,
              ],
              "circle-stroke-color": gridColor,
              "circle-stroke-width": NODE_STROKE.grid,
            }}
          />
        </Source>
      ) : null}

      {/* 4. The plants of Belgium: squares, the size is the capacity class (map-symbols.tsx) */}
      {plants ? (
        <Source id="belgium-plants" type="geojson" data={plants}>
          {plantLayers({
            prefix: PLANT_PREFIX,
            tone: ["get", "tone"],
            visible: toggles.plants && simStage === 0,
          })}
        </Source>
      ) : null}

      {/* 5. The posts of a scenario story (synthetic) */}
      {simPinsGeoJson ? (
        <Source id="sim-signal-pins" type="geojson" data={simPinsGeoJson}>
          <Layer
            id="sim-pins-core"
            type="circle"
            beforeId={SLOT.marks}
            paint={{
              "circle-radius": [
                "case",
                ["==", ["get", "selected"], 1],
                8,
                ["!=", ["get", "sourceType"], "social"],
                6,
                4.5,
              ],
              "circle-color": pinColor,
              "circle-stroke-color": color.card,
              "circle-stroke-width": ["case", ["==", ["get", "selected"], 1], 2.5, 1.5],
            }}
          />
        </Source>
      ) : null}

      {/* The label of the selected post */}
      {selectedPin ? (
        <Marker longitude={selectedPin.lon} latitude={selectedPin.lat} anchor="bottom">
          <div className="pointer-events-none flex flex-col items-center">
            <div className="mb-1.5 flex items-center gap-1.5 rounded-md border border-border-strong bg-card px-2 py-1 text-[10.5px] font-semibold text-foreground shadow-md whitespace-nowrap">
              <span
                className={`size-2 rounded-full ${
                  pinSev === "red"
                    ? "bg-critical"
                    : pinSev === "orange"
                      ? "bg-warning"
                      : pinSev === "resolved"
                        ? "bg-balanced"
                        : "bg-primary"
                }`}
              />
              <span>#{selectedPin.index}</span>
              <span>{selectedPin.shortTag}</span>
              <span className="font-mono text-[9.5px] text-muted-foreground">
                {selectedPin.timestampOffset}
              </span>
            </div>
          </div>
        </Marker>
      ) : null}

      {/* The asset of the scenario, and the labels of the engine result */}
      {scenario && target && simStage > 0 ? (
        <Marker longitude={target.lon} latitude={target.lat} anchor="center">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onInspectAsset({
                kind: `Scenario · ${target.kind}`,
                name: target.name,
                level: simStage === 3 ? "critical" : simStage === 2 ? "warning" : undefined,
                facts: [
                  { label: "Impact", value: target.impactLabel },
                  { label: "Scenario", value: scenario.shortTitle },
                ],
                source: "Engine result · model output, not a measurement",
              });
            }}
            className="relative flex cursor-pointer items-center"
          >
            {(simStage === 2 || simStage === 3) && (
              <span
                className={`absolute -inset-2.5 rounded-full animate-ping ${
                  simStage === 3 ? "bg-critical-border" : "bg-warning-border"
                }`}
              />
            )}
            <div
              className={`relative flex items-center gap-1.5 rounded-md border-2 px-2 py-0.5 text-[10.5px] font-bold shadow-md whitespace-nowrap ${
                simStage === 3
                  ? "border-card bg-critical text-critical-foreground"
                  : simStage === 2
                    ? "border-card bg-warning text-warning-foreground"
                    : simStage === 4
                      ? "border-balanced-border bg-balanced-subtle text-balanced"
                      : "border-card bg-primary text-primary-foreground"
              }`}
            >
              <span>{target.shortName}</span>
              <span className="font-mono text-[9.5px] tabular-nums">
                {simStage >= 3 ? target.impactLabel : simStage === 2 ? "ALERT" : "WATCH"}
              </span>
            </div>
          </button>
        </Marker>
      ) : null}

      {scenario && simStage >= 3 ? (
        <>
          {outLine ? (
            <Marker longitude={outLine.midpoint[0]} latitude={outLine.midpoint[1]} anchor="center">
              <div className="pointer-events-none rounded border-2 border-card bg-critical px-1.5 py-0.5 font-mono text-[10px] font-bold text-critical-foreground shadow-sm">
                {scenario.trippedLines.length === 1
                  ? "LINE"
                  : `${scenario.trippedLines.length} LINES`}{" "}
                OUT
              </div>
            </Marker>
          ) : null}
          {hotLine && hotLine.riskLoadingPct !== null ? (
            <Marker longitude={hotLine.midpoint[0]} latitude={hotLine.midpoint[1]} anchor="center">
              <div className="pointer-events-none rounded border-2 border-card bg-critical px-1.5 py-0.5 font-mono text-[10px] font-bold text-critical-foreground shadow-sm">
                {Math.round(hotLine.riskLoadingPct)}% LOAD
              </div>
            </Marker>
          ) : null}
        </>
      ) : null}
    </>
  );
}
