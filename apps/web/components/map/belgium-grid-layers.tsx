"use client";

import {
  Atom,
  BatteryCharging,
  Droplets,
  Flame,
  Leaf,
  Sun,
  Wind,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useMemo } from "react";
import { Layer, Marker, Source, useMap } from "react-map-gl/maplibre";
import {
  DROGENBOS_TARGET,
  type RebalanceOption,
  type SimNewsPin,
  type SimStage,
  stagePinSeverity,
  visibleSimPins,
} from "./attack-simulation";
import { BELGIUM_BOUNDS, ELIA_GROUP_BOUNDS } from "./config";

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
  fuel: "Nuclear" | "Offshore Wind" | "Wind" | "Hydro" | "Gas" | "Solar" | "Biomass" | "BESS" | "Other";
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

export type LayerToggles = {
  activeLines: boolean;
  inactiveLines: boolean;
  dsoNetwork: boolean;
  windSolar: boolean;
  plants: boolean;
  substations: boolean;
};

export type CameraTarget = {
  kind: "belgium" | "elia_group" | "incident" | "pin";
  seq: number;
  lon?: number;
  lat?: number;
  zoom?: number;
};

export type InspectedAsset = {
  name: string;
  kind: string;
  operator: string;
  metric: string;
  status: string;
  source: string;
  coords?: string;
};

function PlantFuelIcon({ fuel, className = "size-3" }: { fuel: BelgiumPlant["fuel"]; className?: string }) {
  if (fuel === "Nuclear") return <Atom className={className} />;
  if (fuel === "Offshore Wind" || fuel === "Wind") return <Wind className={className} />;
  if (fuel === "Hydro") return <Droplets className={className} />;
  if (fuel === "Gas") return <Flame className={className} />;
  if (fuel === "Solar") return <Sun className={className} />;
  if (fuel === "BESS") return <BatteryCharging className={className} />;
  if (fuel === "Biomass") return <Leaf className={className} />;
  return <Zap className={className} />;
}

function plantStyle(plant: BelgiumPlant): { bg: string; label: string } {
  if (plant.status === "decommissioning") {
    return { bg: "bg-muted text-muted-foreground border-border-strong", label: "DECOMM." };
  }
  if (plant.status === "under_construction") {
    return { bg: "bg-muted text-foreground border-dashed border-foreground-soft", label: "UNDER CONST." };
  }
  switch (plant.fuel) {
    case "Nuclear":
      return { bg: "bg-[#6d28d9] text-white border-white", label: "NUCLEAR" };
    case "Offshore Wind":
      return { bg: "bg-[#0284c7] text-white border-white", label: "OFFSHORE WIND" };
    case "Wind":
      return { bg: "bg-[#0d9488] text-white border-white", label: "WIND" };
    case "Hydro":
      return { bg: "bg-[#1d4ed8] text-white border-white", label: "HYDRO" };
    case "Gas":
      return { bg: "bg-[#c2410c] text-white border-white", label: "GAS CCGT" };
    case "Solar":
      return { bg: "bg-[#ca8a04] text-white border-white", label: "SOLAR" };
    case "BESS":
      return { bg: "bg-[#15803d] text-white border-white", label: "BESS" };
    case "Biomass":
      return { bg: "bg-[#4d7c0f] text-white border-white", label: "BIOMASS" };
    default:
      return { bg: "bg-foreground text-card border-white", label: "PLANT" };
  }
}

/** Smoothly zooms MapLibre camera to Belgium, Elia Group, Drogenbos incident region, or a specific pin. */
export function MapCameraController({
  cameraTarget,
  hasDrawer,
}: {
  cameraTarget: CameraTarget | null;
  hasDrawer: boolean;
}) {
  const { current } = useMap();

  useEffect(() => {
    if (!cameraTarget) return;
    const map = current?.getMap();
    if (!map) return;

    const rightPad = hasDrawer ? 330 : 32;
    if (cameraTarget.kind === "belgium") {
      map.fitBounds(
        [BELGIUM_BOUNDS[0], BELGIUM_BOUNDS[1], BELGIUM_BOUNDS[2], BELGIUM_BOUNDS[3]],
        { padding: { top: 72, bottom: 36, left: 32, right: rightPad }, duration: 900 },
      );
    } else if (cameraTarget.kind === "elia_group") {
      map.fitBounds(
        [ELIA_GROUP_BOUNDS[0], ELIA_GROUP_BOUNDS[1], ELIA_GROUP_BOUNDS[2], ELIA_GROUP_BOUNDS[3]],
        { padding: { top: 72, bottom: 36, left: 32, right: rightPad }, duration: 900 },
      );
    } else if (cameraTarget.kind === "incident") {
      map.flyTo({
        center: DROGENBOS_TARGET.zoomCenter,
        zoom: DROGENBOS_TARGET.zoomLevel,
        padding: { top: 72, bottom: 36, left: 32, right: rightPad },
        duration: 1200,
        essential: true,
      });
    } else if (cameraTarget.kind === "pin" && cameraTarget.lon != null && cameraTarget.lat != null) {
      map.flyTo({
        center: [cameraTarget.lon, cameraTarget.lat],
        zoom: cameraTarget.zoom ?? 12.2,
        padding: { top: 72, bottom: 36, left: 32, right: rightPad },
        duration: 750,
        essential: true,
      });
    }
  }, [cameraTarget, current, hasDrawer]);

  return null;
}

/** Compact bottom-left Asset Inspector Card when clicking any plant, substation, windmill, or grid line. */
export function AssetInspectorCard({
  asset,
  cover,
  onClose,
}: {
  asset: InspectedAsset | null;
  cover: string;
  onClose: () => void;
}) {
  if (!asset) return null;
  return (
    <div
      style={{ left: `calc(${cover} + 0.75rem)` }}
      className="absolute bottom-4 z-20 w-[300px] max-w-[calc(100%-1.5rem)] rounded-xl border border-border-strong bg-card p-3 text-xs text-card-foreground shadow-lg max-md:left-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="rounded bg-primary-subtle px-1.5 py-0.5 font-mono text-[9.5px] font-bold uppercase text-primary">
              {asset.kind}
            </span>
            <span
              className={`rounded px-1.5 py-0.5 font-mono text-[9.5px] font-bold uppercase ${
                asset.status.toLowerCase().includes("active")
                  ? "bg-balanced-subtle text-balanced"
                  : "bg-muted text-muted-foreground"
              }`}
            >
              {asset.status}
            </span>
          </div>
          <div className="mt-1 truncate text-sm font-bold text-foreground">{asset.name}</div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="cursor-pointer rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          aria-label="Close asset inspector"
        >
          <X className="size-3.5" />
        </button>
      </div>

      <div className="mt-2 grid grid-cols-2 gap-1.5 font-mono text-[10.5px]">
        <div className="rounded border border-border bg-background px-2 py-1">
          <div className="text-[8.5px] uppercase text-muted-foreground">Capacity / kV</div>
          <div className="font-bold text-foreground">{asset.metric}</div>
        </div>
        <div className="rounded border border-border bg-background px-2 py-1">
          <div className="text-[8.5px] uppercase text-muted-foreground">Operator</div>
          <div className="truncate font-bold text-foreground">{asset.operator}</div>
        </div>
      </div>

      <div className="mt-2 flex items-center justify-between font-mono text-[9.5px] text-muted-foreground">
        <span className="truncate">{asset.source}</span>
        {asset.coords ? <span className="shrink-0">{asset.coords}</span> : null}
      </div>
    </div>
  );
}

export function BelgiumGridLayers({
  grid,
  toggles,
  simStage,
  previewOption,
  selectedPinId,
  onInspectAsset,
}: {
  grid: BelgiumGridData | undefined;
  toggles: LayerToggles;
  simStage: SimStage;
  previewOption: RebalanceOption | null;
  selectedPinId: string | null;
  onInspectAsset: (asset: InspectedAsset) => void;
}) {
  // Compute dynamic visual state for each Belgian TSO line based on simulation stage & rebalancing option
  const styledLines = useMemo<{ type: "FeatureCollection"; features: GeoLineFeature[] } | null>(() => {
    if (!grid) return null;
    const tripped = new Set(DROGENBOS_TARGET.trippedLineIds);
    const stressed = new Set(DROGENBOS_TARGET.stressedLineIds);
    const overloaded = new Set(DROGENBOS_TARGET.overloadedLineIds);
    const rerouted = new Set(
      (simStage === 3 || simStage === 4) && previewOption ? previewOption.rerouteLineIds : [],
    );
    const isolated = new Set(
      simStage === 4 && previewOption ? previewOption.isolatedLineIds : [],
    );

    const features: GeoLineFeature[] = [];
    for (const f of grid.lines.features) {
      const p = f.properties ?? {};
      const id = Number(p.id);
      const baseStatus = String(p.base_status ?? "active");
      const isBaseInactive = baseStatus !== "active";

      let visualState = isBaseInactive
        ? "inactive"
        : p.kind === "hvdc"
          ? "active_hvdc"
          : p.kind === "ac_380"
            ? "active_380"
            : "active_220";

      if (simStage === 2 && stressed.has(id)) {
        visualState = "stressed";
      } else if (simStage === 3) {
        if (tripped.has(id)) visualState = "tripped";
        else if (rerouted.has(id)) visualState = "rerouted";
        else if (overloaded.has(id)) visualState = "overloaded";
      } else if (simStage === 4) {
        if (isolated.has(id)) visualState = "isolated";
        else if (rerouted.has(id)) visualState = "rerouted";
      }

      const isInactiveKind = visualState === "inactive" || visualState === "isolated";
      if (isInactiveKind && !toggles.inactiveLines) continue;
      if (!isInactiveKind && !toggles.activeLines && visualState.startsWith("active_")) continue;

      features.push({
        ...f,
        properties: { ...p, visual_state: visualState },
      });
    }
    return { type: "FeatureCollection", features };
  }, [grid, toggles.activeLines, toggles.inactiveLines, simStage, previewOption]);

  const simPins = useMemo<SimNewsPin[]>(() => visibleSimPins(simStage), [simStage]);
  const pinSev = stagePinSeverity(simStage);

  const simPinsGeoJson = useMemo<{ type: "FeatureCollection"; features: GeoPointFeature[] } | null>(() => {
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

  const pinHex =
    pinSev === "red"
      ? "#c92a28"
      : pinSev === "orange"
        ? "#d97706"
        : pinSev === "resolved"
          ? "#15803d"
          : "#1660ca";

  return (
    <>
      {/* 1. Belgian DSO Regional Footprints (Fluvius, Sibelga, ORES, RESA, AIEG) */}
      {grid && toggles.dsoNetwork && simStage === 0 ? (
        <Source id="belgium-dso-zones" type="geojson" data={grid.dsoZones}>
          <Layer
            id="be-dso-fill"
            type="fill"
            paint={{
              "fill-color": ["get", "color"],
              "fill-opacity": 0.06,
            }}
          />
          <Layer
            id="be-dso-outline"
            type="line"
            paint={{
              "line-color": ["get", "color"],
              "line-width": 1.4,
              "line-dasharray": [3, 2],
              "line-opacity": 0.55,
            }}
          />
        </Source>
      ) : null}

      {/* DSO Region Labels (idle overview) */}
      {grid && toggles.dsoNetwork && simStage === 0
        ? grid.dsoZones.features.map((z) => {
            const p = z.properties ?? {};
            const lon = Number(p.label_lon);
            const lat = Number(p.label_lat);
            const name = String(p.name ?? "DSO");
            const region = String(p.region ?? "");
            const voltages = String(p.voltages ?? "");
            const customers = String(p.customers ?? "");
            if (Number.isNaN(lon) || Number.isNaN(lat)) return null;
            return (
              <Marker key={String(z.id)} longitude={lon} latitude={lat} anchor="center">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onInspectAsset({
                      name: `${name} DSO Network`,
                      kind: "DSO",
                      operator: `${name} (${region})`,
                      metric: voltages,
                      status: "ACTIVE",
                      source: customers,
                    });
                  }}
                  className="cursor-pointer rounded border border-border-strong bg-card px-1.5 py-0.5 font-mono text-[9.5px] font-bold tracking-wider uppercase text-foreground-soft shadow-xs hover:border-primary hover:text-primary"
                >
                  DSO · {name}
                </button>
              </Marker>
            );
          })
        : null}

      {/* 2. REAL OpenStreetMap / OpenInfraMap Live Vector Tiles (150 kV, 70 kV, DSO <70 kV, Windmills, Solar, Substations) */}
      <Source
        id="oim-power"
        type="vector"
        tiles={["https://openinframap.org/map/power/{z}/{x}/{y}.pbf"]}
        maxzoom={17}
      >
        {/* Real Elia 150 kV Sub-Transmission Lines */}
        <Layer
          id="oim-sub-150"
          source-layer="power_line"
          type="line"
          minzoom={6}
          filter={[
            "all",
            ["!=", ["get", "construction"], true],
            ["!=", ["get", "disused"], true],
            [">=", ["coalesce", ["get", "voltage"], 0], 110],
            ["<", ["coalesce", ["get", "voltage"], 0], 200],
          ]}
          layout={{
            visibility: toggles.dsoNetwork ? "visible" : "none",
            "line-cap": "round",
            "line-join": "round",
          }}
          paint={{
            "line-color": "#0d9488",
            "line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.8, 11, 2],
            "line-opacity": simStage >= 2 ? 0.35 : 0.72,
          }}
        />

        {/* Real 70 kV Sub-Transmission & DSO Feeder Lines */}
        <Layer
          id="oim-sub-70"
          source-layer="power_line"
          type="line"
          minzoom={7}
          filter={[
            "all",
            ["!=", ["get", "construction"], true],
            ["!=", ["get", "disused"], true],
            [">=", ["coalesce", ["get", "voltage"], 0], 50],
            ["<", ["coalesce", ["get", "voltage"], 0], 110],
          ]}
          layout={{
            visibility: toggles.dsoNetwork ? "visible" : "none",
            "line-cap": "round",
            "line-join": "round",
          }}
          paint={{
            "line-color": "#0284c7",
            "line-width": ["interpolate", ["linear"], ["zoom"], 7, 0.6, 12, 1.8],
            "line-opacity": simStage >= 2 ? 0.25 : 0.6,
          }}
        />

        {/* Real Belgian DSO Distribution Lines (<50 kV: 36 kV / 15 kV / 11 kV — Fluvius, Sibelga, ORES, RESA) */}
        <Layer
          id="oim-dso-dist"
          source-layer="power_line"
          type="line"
          minzoom={9}
          filter={[
            "all",
            ["!=", ["get", "construction"], true],
            ["!=", ["get", "disused"], true],
            ["<", ["coalesce", ["get", "voltage"], 0], 50],
          ]}
          layout={{
            visibility: toggles.dsoNetwork ? "visible" : "none",
            "line-cap": "round",
            "line-join": "round",
          }}
          paint={{
            "line-color": "#10b981",
            "line-width": ["interpolate", ["linear"], ["zoom"], 9, 0.7, 13, 1.8],
            "line-opacity": simStage >= 2 ? 0.25 : 0.65,
          }}
        />

        {/* Real Under-Construction & Disused OSM Lines (dashed grey) */}
        <Layer
          id="oim-inactive"
          source-layer="power_line"
          type="line"
          minzoom={7}
          filter={["any", ["==", ["get", "construction"], true], ["==", ["get", "disused"], true]]}
          layout={{
            visibility: toggles.inactiveLines ? "visible" : "none",
            "line-cap": "butt",
            "line-join": "round",
          }}
          paint={{
            "line-color": "#7b8491",
            "line-width": ["interpolate", ["linear"], ["zoom"], 7, 1.2, 12, 2.4],
            "line-dasharray": [2, 2],
            "line-opacity": 0.85,
          }}
        />

        {/* Real Individual Wind Turbines / Windmills across Belgium & North Sea */}
        <Layer
          id="oim-wind-turbines"
          source-layer="power_generator"
          type="circle"
          minzoom={7}
          filter={["==", ["get", "source"], "wind"]}
          layout={{ visibility: toggles.windSolar ? "visible" : "none" }}
          paint={{
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 7, 2, 12, 4.5],
            "circle-color": "#06b6d4",
            "circle-stroke-color": "#ffffff",
            "circle-stroke-width": 1,
            "circle-opacity": simStage >= 2 ? 0.4 : 0.9,
          }}
        />

        {/* Real Solar Farms / Arrays */}
        <Layer
          id="oim-solar-farms"
          source-layer="power_generator"
          type="circle"
          minzoom={8}
          filter={["==", ["get", "source"], "solar"]}
          layout={{ visibility: toggles.windSolar ? "visible" : "none" }}
          paint={{
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 2, 12, 4],
            "circle-color": "#eab308",
            "circle-stroke-color": "#ffffff",
            "circle-stroke-width": 0.8,
            "circle-opacity": simStage >= 2 ? 0.35 : 0.85,
          }}
        />

        {/* Real TSO + DSO Substations (hundreds across Belgium as you zoom in) */}
        <Layer
          id="oim-substations"
          source-layer="power_substation_point"
          type="circle"
          minzoom={9}
          layout={{ visibility: toggles.substations ? "visible" : "none" }}
          paint={{
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 2.5, 13, 5],
            "circle-color": [
              "case",
              ["any", ["==", ["get", "construction"], true], ["==", ["get", "disused"], true]],
              "#9aa3af",
              "#f8fafc",
            ],
            "circle-stroke-color": "#334155",
            "circle-stroke-width": 1.2,
            "circle-opacity": 0.9,
          }}
        />
      </Source>

      {/* 3. Elia Belgium 380 / 220 kV & HVDC Transmission Backbone (with Live Attack Simulation States) */}
      {styledLines ? (
        <Source id="belgium-elia-grid" type="geojson" data={styledLines}>
          <Layer
            id="be-lines-sim-halo"
            type="line"
            filter={[
              "in",
              ["get", "visual_state"],
              ["literal", ["stressed", "tripped", "overloaded", "rerouted"]],
            ]}
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={{
              "line-color": [
                "match",
                ["get", "visual_state"],
                "stressed",
                "#f59e0b",
                "tripped",
                "#ef4444",
                "overloaded",
                "#ef4444",
                "rerouted",
                "#22c55e",
                "#1660ca",
              ],
              "line-width": 12,
              "line-opacity": 0.28,
            }}
          />

          <Layer
            id="be-lines-active-380"
            type="line"
            filter={["==", ["get", "visual_state"], "active_380"]}
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={{
              "line-color": "#1660ca",
              "line-width": ["interpolate", ["linear"], ["zoom"], 6, 2.4, 11, 3.8],
              "line-opacity": simStage >= 2 ? 0.55 : 0.92,
            }}
          />

          <Layer
            id="be-lines-active-220"
            type="line"
            filter={["==", ["get", "visual_state"], "active_220"]}
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={{
              "line-color": "#3d7bd9",
              "line-width": ["interpolate", ["linear"], ["zoom"], 6, 1.5, 11, 2.5],
              "line-opacity": simStage >= 2 ? 0.45 : 0.82,
            }}
          />

          <Layer
            id="be-lines-hvdc"
            type="line"
            filter={["==", ["get", "visual_state"], "active_hvdc"]}
            layout={{ "line-cap": "butt", "line-join": "round" }}
            paint={{
              "line-color": "#694daf",
              "line-width": ["interpolate", ["linear"], ["zoom"], 6, 2.5, 11, 3.8],
              "line-dasharray": [4, 2, 1, 2],
              "line-opacity": 0.95,
            }}
          />

          <Layer
            id="be-lines-inactive"
            type="line"
            filter={["in", ["get", "visual_state"], ["literal", ["inactive", "isolated"]]]}
            layout={{ "line-cap": "butt", "line-join": "round" }}
            paint={{
              "line-color": "#7b8491",
              "line-width": ["interpolate", ["linear"], ["zoom"], 6, 2.2, 11, 3.5],
              "line-dasharray": [2.2, 2.2],
              "line-opacity": 0.95,
            }}
          />

          <Layer
            id="be-lines-stressed"
            type="line"
            filter={["==", ["get", "visual_state"], "stressed"]}
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={{ "line-color": "#d97706", "line-width": 4.5, "line-opacity": 1 }}
          />

          <Layer
            id="be-lines-tripped"
            type="line"
            filter={["==", ["get", "visual_state"], "tripped"]}
            layout={{ "line-cap": "butt", "line-join": "round" }}
            paint={{
              "line-color": "#c92a28",
              "line-width": 5,
              "line-dasharray": [2, 2],
              "line-opacity": 1,
            }}
          />

          <Layer
            id="be-lines-overloaded"
            type="line"
            filter={["==", ["get", "visual_state"], "overloaded"]}
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={{ "line-color": "#c92a28", "line-width": 4.5, "line-opacity": 0.95 }}
          />

          <Layer
            id="be-lines-rerouted"
            type="line"
            filter={["==", ["get", "visual_state"], "rerouted"]}
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={{ "line-color": "#15803d", "line-width": 5.2, "line-opacity": 1 }}
          />
        </Source>
      ) : null}

      {/* 4. Official Elia High-Voltage Substations (GridKit + Elia ods121) */}
      {grid && toggles.substations ? (
        <Source id="belgium-substations" type="geojson" data={grid.substations}>
          <Layer
            id="be-substations-dots"
            type="circle"
            paint={{
              "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 3.2, 11, 5.2],
              "circle-color": [
                "case",
                ["==", ["get", "id"], DROGENBOS_TARGET.substationId],
                simStage === 3 ? "#c92a28" : simStage === 2 ? "#d97706" : "#1660ca",
                ["==", ["get", "status"], "inactive"],
                "#9aa3af",
                "#ffffff",
              ],
              "circle-stroke-color": "#131b27",
              "circle-stroke-width": 1.6,
            }}
          />
        </Source>
      ) : null}

      {/* 5. 34–72 Geo-Located Signal Pins (WebGL) */}
      {simPinsGeoJson ? (
        <Source id="sim-signal-pins" type="geojson" data={simPinsGeoJson}>
          <Layer
            id="sim-pins-glow"
            type="circle"
            paint={{
              "circle-radius": ["interpolate", ["linear"], ["zoom"], 7, 9, 12, 16],
              "circle-color": pinHex,
              "circle-opacity": simStage === 3 ? 0.24 : 0.16,
              "circle-blur": 0.75,
            }}
          />
          <Layer
            id="sim-pins-core"
            type="circle"
            paint={{
              "circle-radius": [
                "case",
                ["==", ["get", "selected"], 1],
                8.5,
                ["==", ["get", "sourceType"], "grid_telemetry"],
                7.5,
                ["!=", ["get", "sourceType"], "social"],
                6.5,
                5,
              ],
              "circle-color": pinHex,
              "circle-stroke-color": "#ffffff",
              "circle-stroke-width": ["case", ["==", ["get", "selected"], 1], 2.5, 1.5],
              "circle-opacity": 0.96,
            }}
          />
        </Source>
      ) : null}

      {/* Selected Signal Reticle Callout */}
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

      {/* On-Map Live Corridor Telemetry Badges */}
      {simStage === 3 ? (
        <>
          <Marker
            longitude={DROGENBOS_TARGET.trippedMarkerCoord[0]}
            latitude={DROGENBOS_TARGET.trippedMarkerCoord[1]}
            anchor="center"
          >
            <div className="pointer-events-none rounded border-2 border-card bg-critical px-1.5 py-0.5 font-mono text-[10px] font-bold text-critical-foreground shadow-md">
              ✕ 5384 TRIP
            </div>
          </Marker>
          <Marker
            longitude={DROGENBOS_TARGET.overloadMarkerCoord[0]}
            latitude={DROGENBOS_TARGET.overloadMarkerCoord[1]}
            anchor="center"
          >
            <div className="pointer-events-none rounded border-2 border-card bg-critical px-1.5 py-0.5 font-mono text-[10px] font-bold text-critical-foreground shadow-md">
              ▲ 112% LOAD
            </div>
          </Marker>
        </>
      ) : null}

      {(simStage === 3 || simStage === 4) && previewOption ? (
        <Marker
          longitude={previewOption.rerouteMarkerCoord[0]}
          latitude={previewOption.rerouteMarkerCoord[1]}
          anchor="center"
        >
          <div className="pointer-events-none rounded border-2 border-card bg-balanced px-1.5 py-0.5 font-mono text-[10px] font-bold text-balanced-foreground shadow-md">
            {simStage === 4 ? "✓" : "→"} {previewOption.code} · {previewOption.maxLoadingAfterPct}%
          </div>
        </Marker>
      ) : null}

      {/* 6. Fuel-Typed Clickable Belgian Power Plants (Nuclear, Offshore Wind, Hydro, Gas, Solar, BESS, Biomass) */}
      {grid && toggles.plants
        ? grid.plants.map((p) => {
            const isTarget = p.name.toUpperCase().includes("DROGENBOS");
            if (!isTarget && simStage > 0) return null;
            const style = plantStyle(p);
            const isFlagship =
              p.fuel === "Nuclear" ||
              p.fuel === "Hydro" ||
              p.id === "be-offshore-pe-island" ||
              p.id === "be-offshore-seamade";

            return (
              <Marker key={p.id} longitude={p.lon} latitude={p.lat} anchor="center">
                {isTarget ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onInspectAsset({
                        name: p.name,
                        kind: p.fuel,
                        operator: p.operator,
                        metric: `${p.capacity_mw} MW · ${p.grid_level}`,
                        status: simStage === 3 ? "TRIPPED" : simStage === 4 ? "ISOLATED" : "ACTIVE",
                        source: "Elia / JRC Plant Registry",
                        coords: `${p.lat.toFixed(3)}°N, ${p.lon.toFixed(3)}°E`,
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
                      title={`${p.name} (${p.capacity_mw} MW ${p.fuel})`}
                      className={`relative flex items-center gap-1 rounded-md border-2 px-2 py-0.5 text-[10.5px] font-bold shadow-md whitespace-nowrap ${
                        simStage === 3
                          ? "border-card bg-critical text-critical-foreground"
                          : simStage === 2
                            ? "border-card bg-warning text-warning-foreground"
                            : simStage === 4
                              ? "border-balanced-border bg-balanced-subtle text-balanced"
                              : "border-card bg-[#c2410c] text-white"
                      }`}
                    >
                      <Flame className="size-3 shrink-0" />
                      <span>DROGENBOS</span>
                      <span className="font-mono text-[9.5px]">
                        {simStage === 3
                          ? "-465 MW"
                          : simStage === 2
                            ? "91%"
                            : simStage === 4
                              ? "ISOLATED"
                              : `${p.capacity_mw} MW`}
                      </span>
                    </div>
                  </button>
                ) : (
                  <button
                    type="button"
                    title={`${p.name} · ${p.capacity_mw} MW (${p.fuel})`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onInspectAsset({
                        name: p.name,
                        kind: style.label,
                        operator: p.operator,
                        metric: `${p.capacity_mw} MW · ${p.grid_level}`,
                        status:
                          p.status === "under_construction"
                            ? "UNDER CONST."
                            : p.status === "decommissioning"
                              ? "DECOMM."
                              : "ACTIVE",
                        source: "2026 BE Generation Fleet",
                        coords: `${p.lat.toFixed(3)}°N, ${p.lon.toFixed(3)}°E`,
                      });
                    }}
                    className={`group flex cursor-pointer items-center gap-1 rounded-full border shadow-sm transition-transform hover:scale-115 ${
                      isFlagship ? "px-1.5 py-0.5" : "p-1"
                    } ${style.bg}`}
                  >
                    <PlantFuelIcon fuel={p.fuel} className="size-3 shrink-0" />
                    {isFlagship ? (
                      <span className="font-mono text-[9px] font-bold whitespace-nowrap">
                        {p.name.split(" ")[0]} {p.status === "active" ? `${p.capacity_mw}` : ""}
                      </span>
                    ) : null}
                  </button>
                )}
              </Marker>
            );
          })
        : null}
    </>
  );
}
