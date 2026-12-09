"use client";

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
    plants: number;
    total_plant_mw: number;
  };
  lines: { type: "FeatureCollection"; features: GeoLineFeature[] };
  substations: { type: "FeatureCollection"; features: GeoPointFeature[] };
  plants: {
    id: string;
    name: string;
    fuel: string;
    capacity_mw: number;
    lat: number;
    lon: number;
    owner?: string;
  }[];
};

export type LayerToggles = {
  activeLines: boolean;
  inactiveLines: boolean;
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

    const rightPad = hasDrawer ? 360 : 32;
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

export function BelgiumGridLayers({
  grid,
  toggles,
  simStage,
  previewOption,
  selectedPinId,
}: {
  grid: BelgiumGridData | undefined;
  toggles: LayerToggles;
  simStage: SimStage;
  previewOption: RebalanceOption | null;
  selectedPinId: string | null;
}) {
  // Compute dynamic visual state for each Belgian line based on simulation stage & rebalancing option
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

  // Render all 34-72 signal posts natively via WebGL GeoJSON for buttery 60fps performance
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
      {/* Elia Belgium 220-380 kV & HVDC Transmission Infrastructure */}
      {styledLines ? (
        <Source id="belgium-elia-grid" type="geojson" data={styledLines}>
          {/* Outer glow for highlighted simulation lines */}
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

          {/* Active 380 kV lines */}
          <Layer
            id="be-lines-active-380"
            type="line"
            filter={["==", ["get", "visual_state"], "active_380"]}
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={{
              "line-color": "#1660ca",
              "line-width": ["interpolate", ["linear"], ["zoom"], 6, 2.2, 11, 3.6],
              "line-opacity": simStage >= 2 ? 0.55 : 0.88,
            }}
          />

          {/* Active 220 kV lines */}
          <Layer
            id="be-lines-active-220"
            type="line"
            filter={["==", ["get", "visual_state"], "active_220"]}
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={{
              "line-color": "#3d7bd9",
              "line-width": ["interpolate", ["linear"], ["zoom"], 6, 1.4, 11, 2.4],
              "line-opacity": simStage >= 2 ? 0.45 : 0.78,
            }}
          />

          {/* Active HVDC interconnectors */}
          <Layer
            id="be-lines-hvdc"
            type="line"
            filter={["==", ["get", "visual_state"], "active_hvdc"]}
            layout={{ "line-cap": "butt", "line-join": "round" }}
            paint={{
              "line-color": "#694daf",
              "line-width": ["interpolate", ["linear"], ["zoom"], 6, 2.4, 11, 3.6],
              "line-dasharray": [4, 2, 1, 2],
              "line-opacity": 0.92,
            }}
          />

          {/* Inactive / Maintenance / Under-construction / Isolated lines (dashed grey) */}
          <Layer
            id="be-lines-inactive"
            type="line"
            filter={["in", ["get", "visual_state"], ["literal", ["inactive", "isolated"]]]}
            layout={{ "line-cap": "butt", "line-join": "round" }}
            paint={{
              "line-color": "#7b8491",
              "line-width": ["interpolate", ["linear"], ["zoom"], 6, 2, 11, 3.4],
              "line-dasharray": [2.2, 2.2],
              "line-opacity": 0.95,
            }}
          />

          {/* Stage 2: Stressed feeder lines (solid orange) */}
          <Layer
            id="be-lines-stressed"
            type="line"
            filter={["==", ["get", "visual_state"], "stressed"]}
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={{ "line-color": "#d97706", "line-width": 4.5, "line-opacity": 1 }}
          />

          {/* Stage 3: Tripped inactive feeder (dashed crimson red) */}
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

          {/* Stage 3: Overloaded neighboring corridors (solid red) */}
          <Layer
            id="be-lines-overloaded"
            type="line"
            filter={["==", ["get", "visual_state"], "overloaded"]}
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={{ "line-color": "#c92a28", "line-width": 4.5, "line-opacity": 0.95 }}
          />

          {/* Stage 3 preview / Stage 4 active: Rerouted balanced corridor (solid emerald green) */}
          <Layer
            id="be-lines-rerouted"
            type="line"
            filter={["==", ["get", "visual_state"], "rerouted"]}
            layout={{ "line-cap": "round", "line-join": "round" }}
            paint={{ "line-color": "#15803d", "line-width": 5.2, "line-opacity": 1 }}
          />
        </Source>
      ) : null}

      {/* Belgian Substations */}
      {grid && toggles.substations ? (
        <Source id="belgium-substations" type="geojson" data={grid.substations}>
          <Layer
            id="be-substations-dots"
            type="circle"
            paint={{
              "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 3, 11, 5],
              "circle-color": [
                "case",
                ["==", ["get", "id"], DROGENBOS_TARGET.substationId],
                simStage === 3 ? "#c92a28" : simStage === 2 ? "#d97706" : "#1660ca",
                ["==", ["get", "status"], "inactive"],
                "#9aa3af",
                "#ffffff",
              ],
              "circle-stroke-color": "#131b27",
              "circle-stroke-width": 1.5,
            }}
          />
        </Source>
      ) : null}

      {/* 34–72 Geo-Located Signal Pins rendered smoothly on WebGL (Blue -> Orange -> Red -> Green) */}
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

      {/* Selected Signal Reticle Callout on Map */}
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

      {/* On-Map Live Corridor Telemetry Badges (Eyes stay on the map!) */}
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

      {/* Belgian Power Plants (highlight Drogenbos TGV target with crisp visual HUD badge) */}
      {grid && toggles.plants
        ? grid.plants.map((p) => {
            const isTarget = p.name.toUpperCase().includes("DROGENBOS");
            if (!isTarget && simStage > 0) return null;
            return (
              <Marker key={p.id} longitude={p.lon} latitude={p.lat} anchor="center">
                {isTarget ? (
                  <div className="relative flex items-center">
                    {(simStage === 2 || simStage === 3) && (
                      <span
                        className={`absolute -inset-2.5 rounded-full animate-ping ${
                          simStage === 3 ? "bg-critical-border" : "bg-warning-border"
                        }`}
                      />
                    )}
                    <div
                      title={`${p.name} (${p.capacity_mw} MW ${p.fuel})`}
                      className={`relative flex items-center gap-1.5 rounded-md border-2 px-2 py-0.5 text-[11px] font-bold shadow-md whitespace-nowrap ${
                        simStage === 3
                          ? "border-card bg-critical text-critical-foreground"
                          : simStage === 2
                            ? "border-card bg-warning text-warning-foreground"
                            : simStage === 4
                              ? "border-balanced-border bg-balanced-subtle text-balanced"
                              : "border-card bg-foreground text-card"
                      }`}
                    >
                      <span>⚡ DROGENBOS</span>
                      <span className="font-mono text-[10px]">
                        {simStage === 3
                          ? "-465 MW"
                          : simStage === 2
                            ? "91%"
                            : simStage === 4
                              ? "ISOLATED"
                              : `${p.capacity_mw} MW`}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div
                    title={`${p.name} · ${p.capacity_mw} MW ${p.fuel}`}
                    className="size-2.5 rounded-sm border border-card bg-foreground-soft shadow-xs"
                  />
                )}
              </Marker>
            );
          })
        : null}
    </>
  );
}
