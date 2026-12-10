"use client";

// The full-size map of the home page: Belgium (Elia) 380/220 kV + real OSM 150/70 kV + DSO network,
// fuel-typed Belgian plants (Nuclear, Offshore Wind, Windmills, Hydro, Gas, Solar, BESS), and simulation pins.
import "maplibre-gl/dist/maplibre-gl.css";

import * as maplibregl from "maplibre-gl";
import { type RefObject, useEffect, useMemo, useRef } from "react";
import Map, {
  AttributionControl,
  NavigationControl,
  ScaleControl,
  type MapProps,
  useMap,
} from "react-map-gl/maplibre";
import {
  type SimNewsPin,
  type SimStage,
  type SimulationScenario,
} from "./attack-simulation";
import {
  type BelgiumGridData,
  BelgiumGridLayers,
  type CameraTarget,
  type InspectedAsset,
  type LayerToggles,
  MapCameraController,
} from "./belgium-grid-layers";
import { BASEMAP_STYLE, BELGIUM_BOUNDS, MAP_ID } from "./config";
import { lengthPx } from "./css-length";
import type { PinGroup } from "./event-groups";
import { EventPins } from "./event-pins";
import { KeepSelectionVisible } from "./keep-selection-visible";
import { mapMemory, rememberView } from "./map-memory";

maplibregl.setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).href);

const [WEST, SOUTH, EAST, NORTH] = BELGIUM_BOUNDS;
const BELGIUM_AREA: [number, number, number, number] = [WEST, SOUTH, EAST, NORTH];
const FIT_PADDING = 36;

const INITIAL_VIEW: NonNullable<MapProps["initialViewState"]> = {
  bounds: BELGIUM_AREA,
  fitBoundsOptions: { padding: FIT_PADDING },
};

function SidebarPadding({ cover }: { cover: string }) {
  const { current } = useMap();
  // The cover that the padding has now. The effect changes the map only when the cover changes: a
  // second run with the same cover (Strict Mode) must not stop a camera move with a jump.
  const appliedCover = useRef<string | null>(null);

  useEffect(() => {
    const map = current?.getMap();
    if (!map || appliedCover.current === cover) return;
    const first = appliedCover.current === null;
    appliedCover.current = cover;
    const container = map.getContainer();

    if (first) {
      const saved = mapMemory.view;
      if (!saved) {
        const { top = 0, right = 0, bottom = 0 } = map.getPadding();
        map.setPadding({ top, right, bottom, left: lengthPx(container, cover) });
        map.fitBounds(BELGIUM_AREA, {
          padding: { top: 76, bottom: 36, left: 32, right: 32 },
          duration: 0,
        });
        return;
      }
      // A new map after a visit to another page: it shows the view that the person left. The
      // step below then keeps that view in place if the sidebar has a different width now.
      map.jumpTo(saved);
    }

    const { top = 0, right = 0, bottom = 0 } = map.getPadding();
    const padding = { top, right, bottom, left: lengthPx(container, cover) };
    const width = container.clientWidth - padding.left - padding.right;
    const height = container.clientHeight - padding.top - padding.bottom;
    const center = map.unproject([padding.left + width / 2, padding.top + height / 2]);
    map.jumpTo({ center, padding });
  }, [current, cover]);

  return null;
}

export default function MapView({
  cover,
  groups,
  selected,
  onSelect,
  panelRef,
  grid,
  toggles,
  scenario,
  simStage,
  simPins,
  selectedPinId,
  onSelectPin,
  cameraTarget,
  onInspectAsset,
}: {
  cover: string;
  groups: readonly PinGroup[];
  selected: PinGroup | null;
  onSelect: (key: string | null) => void;
  panelRef: RefObject<HTMLElement | null>;
  grid: BelgiumGridData | undefined;
  toggles: LayerToggles;
  scenario: SimulationScenario | null;
  simStage: SimStage;
  simPins: SimNewsPin[];
  selectedPinId: string | null;
  onSelectPin: (pin: SimNewsPin) => void;
  cameraTarget: CameraTarget | null;
  onInspectAsset: (asset: InspectedAsset | null) => void;
}) {
  const interactiveLayerIds = useMemo(() => {
    const ids: string[] = [];
    if (simStage > 0) ids.push("sim-pins-core");
    if (grid && toggles.substations) ids.push("be-substations-dots");
    if (toggles.substations) ids.push("oim-substations");
    if (toggles.windSolar) ids.push("oim-wind-turbines", "oim-solar-farms");
    if (toggles.dsoNetwork) ids.push("oim-sub-150", "oim-sub-70", "oim-dso-dist");
    if (grid && toggles.activeLines) {
      ids.push("be-lines-active-380", "be-lines-active-220", "be-lines-hvdc");
    }
    return ids;
  }, [simStage, grid, toggles]);

  return (
    <Map
      id={MAP_ID}
      mapLib={maplibregl}
      initialViewState={INITIAL_VIEW}
      mapStyle={BASEMAP_STYLE}
      minZoom={2}
      maxZoom={18}
      dragRotate={false}
      pitchWithRotate={false}
      touchPitch={false}
      maxPitch={0}
      attributionControl={false}
      onLoad={(event) => event.target.touchZoomRotate.disableRotation()}
      onMoveEnd={(event) => rememberView(event.target)}
      interactiveLayerIds={interactiveLayerIds}
      onClick={(event) => {
        const feats = event.features ?? [];
        const simHit = feats.find((f) => f.layer?.id === "sim-pins-core");
        if (simHit && typeof simHit.properties?.id === "string") {
          const found = scenario?.pins.find((pin) => pin.id === simHit.properties?.id);
          if (found) {
            onSelectPin(found);
            return;
          }
        }

        const infraHit = feats[0];
        if (infraHit) {
          const lid = infraHit.layer?.id ?? "";
          const p = (infraHit.properties ?? {}) as Record<string, unknown>;
          const coords = `${event.lngLat.lat.toFixed(3)}°N, ${event.lngLat.lng.toFixed(3)}°E`;

          if (lid === "be-substations-dots") {
            onInspectAsset({
              name: String(p.name ?? "Elia Substation"),
              kind: String(p.symbol ?? "Substation"),
              operator: String(p.operator ?? "Elia"),
              metric: `${p.kv ?? 380} kV`,
              status: p.status === "inactive" ? "UNDER CONST." : "ACTIVE",
              source: String(p.source ?? "Elia / ENTSO-E"),
              coords,
            });
            return;
          }

          if (lid === "oim-substations") {
            const volt = p.voltage ? `${p.voltage} kV` : "TSO / DSO";
            onInspectAsset({
              name: String(p.name || p.ref || "Belgian Substation"),
              kind: String(p.substation || "Substation"),
              operator: String(p.operator || "Elia / DSO"),
              metric: volt,
              status: p.construction ? "UNDER CONST." : p.disused ? "DISUSED" : "ACTIVE",
              source: "OpenStreetMap / OpenInfraMap",
              coords,
            });
            return;
          }

          if (lid === "oim-wind-turbines" || lid === "oim-solar-farms") {
            const isWind = lid === "oim-wind-turbines";
            onInspectAsset({
              name: String(p.name || (isWind ? "Wind Turbine" : "Solar Array")),
              kind: isWind ? "WIND TURBINE" : "SOLAR",
              operator: String(p.operator || "Belgian Renewable Producer"),
              metric: p.output ? `${p.output} MW` : isWind ? "Onshore / Offshore" : "PV Array",
              status: p.construction ? "UNDER CONST." : "ACTIVE",
              source: "OpenStreetMap / OpenInfraMap",
              coords,
            });
            return;
          }

          if (lid.startsWith("oim-sub") || lid === "oim-dso-dist" || lid.startsWith("be-lines")) {
            const kv = p.kv ?? p.voltage;
            onInspectAsset({
              name: String(p.name || p.ref || "Transmission / DSO Corridor"),
              kind: lid === "oim-dso-dist" ? "DSO FEEDER" : lid.startsWith("oim-sub") ? "SUB-TSO" : "ELIA TSO",
              operator: String(p.operator || (lid === "oim-dso-dist" ? "DSO (Fluvius/ORES/Sibelga)" : "Elia")),
              metric: kv ? `${kv} kV` : "Distribution",
              status: p.construction ? "UNDER CONST." : p.disused ? "DISUSED" : "ACTIVE",
              source: lid.startsWith("be-lines") ? "ENTSO-E / GridKit" : "OpenStreetMap / OpenInfraMap",
              coords,
            });
            return;
          }
        }

        onInspectAsset(null);
        onSelect(null);
      }}
      style={{ position: "absolute", inset: 0 }}
    >
      <SidebarPadding cover={cover} />
      <MapCameraController cameraTarget={cameraTarget} scenario={scenario} hasDrawer={simStage > 0} />
      <BelgiumGridLayers
        grid={grid}
        toggles={toggles}
        scenario={scenario}
        simStage={simStage}
        simPins={simPins}
        selectedPinId={selectedPinId}
        onInspectAsset={(a) => onInspectAsset(a)}
      />
      <EventPins groups={groups} selectedKey={selected?.key ?? null} onSelect={onSelect} />
      <KeepSelectionVisible point={selected} cover={cover} panelRef={panelRef} />
      <AttributionControl compact position="bottom-right" />
      <NavigationControl position="bottom-right" showCompass={false} />
      <ScaleControl position="bottom-right" unit="metric" />
    </Map>
  );
}
