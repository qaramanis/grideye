"use client";

// The full-size map of the home page: Belgium (Elia) 380/220 kV + real OSM 150/70 kV + DSO network,
// fuel-typed Belgian plants (Nuclear, Offshore Wind, Windmills, Hydro, Gas, Solar, BESS), and simulation pins.
import "maplibre-gl/dist/maplibre-gl.css";

import type { MapEvent } from "@grideye/shared";
import * as maplibregl from "maplibre-gl";
import { useEffect, useMemo, useRef } from "react";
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
import {
  EUROPE_FUEL_LABELS,
  EUROPE_GRID_ATTRIBUTION,
  EUROPE_LAYER_IDS,
  EVENT_LAYER_IDS,
  EuropeGridLayers,
  EventRadiusLayers,
} from "./europe-grid-layers";
import type { WeatherItem } from "@/lib/queries/weather";
import { lengthPx } from "./css-length";
import { mapMemory, rememberView } from "./map-memory";
import { WeatherLayers } from "./weather-layers";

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
  grid,
  toggles,
  scenario,
  simStage,
  simPins,
  selectedPinId,
  onSelectPin,
  cameraTarget,
  onInspectAsset,
  events,
  weather,
}: {
  cover: string;
  grid: BelgiumGridData | undefined;
  toggles: LayerToggles;
  scenario: SimulationScenario | null;
  simStage: SimStage;
  simPins: SimNewsPin[];
  selectedPinId: string | null;
  onSelectPin: (pin: SimNewsPin) => void;
  cameraTarget: CameraTarget | null;
  onInspectAsset: (asset: InspectedAsset | null) => void;
  events: MapEvent[];
  weather: WeatherItem[];
}) {
  const interactiveLayerIds = useMemo(() => {
    const ids: string[] = [];
    if (simStage > 0) ids.push("sim-pins-core");
    if (toggles.events && simStage === 0) ids.push(EVENT_LAYER_IDS.dot, EVENT_LAYER_IDS.fill);
    if (toggles.europeGrid) {
      ids.push(
        EUROPE_LAYER_IDS.hvdcElia,
        EUROPE_LAYER_IDS.hvdc,
        EUROPE_LAYER_IDS.lines50Hz380,
        EUROPE_LAYER_IDS.lines50Hz220,
        EUROPE_LAYER_IDS.lines380,
        EUROPE_LAYER_IDS.lines220,
      );
      if (toggles.substations) ids.push(EUROPE_LAYER_IDS.substations50Hz, EUROPE_LAYER_IDS.substations);
      if (toggles.inactiveLines) ids.push(EUROPE_LAYER_IDS.projects);
    }
    if (toggles.plants) ids.push(EUROPE_LAYER_IDS.plants50Hz, EUROPE_LAYER_IDS.plants);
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

        // The event and the Central Europe layers (europe-grid-layers.tsx). An event wins over the grid.
        const coordsText = `${event.lngLat.lat.toFixed(3)}°N, ${event.lngLat.lng.toFixed(3)}°E`;
        const eventHit =
          feats.find((f) => f.layer?.id === EVENT_LAYER_IDS.dot) ??
          feats.find((f) => f.layer?.id === EVENT_LAYER_IDS.fill);
        if (eventHit) {
          const p = (eventHit.properties ?? {}) as Record<string, unknown>;
          onInspectAsset({
            name: String(p.title ?? "Event"),
            kind: `Event · ${String(p.levelLabel ?? "")}`,
            operator: String(p.place || "Place not named"),
            metric: `${String(p.radiusKm)} km radius (${String(p.precision)})`,
            status: String(p.evidence ?? "unverified"),
            source: `${String(p.sources ?? 0)} independent sources${p.outlet ? ` · ${String(p.outlet)}` : ""}`,
            coords: coordsText,
          });
          return;
        }
        const euHit = feats.find((f) => (f.layer?.id ?? "").startsWith("eu-"));
        if (euHit && feats[0]?.layer?.id.startsWith("eu-")) {
          const lid = euHit.layer?.id ?? "";
          const p = (euHit.properties ?? {}) as Record<string, unknown>;
          const osm = "OpenStreetMap (ODbL) · PyPSA-Eur";
          if (lid === EUROPE_LAYER_IDS.plants || lid === EUROPE_LAYER_IDS.plants50Hz) {
            onInspectAsset({
              name: String(p.name ?? "Power plant"),
              kind: EUROPE_FUEL_LABELS[String(p.fuel)] ?? String(p.fuel ?? "Plant"),
              operator: p.tso ? String(p.tso) : String(p.country ?? ""),
              metric: `${Number(p.mw ?? 0).toLocaleString("en")} MW`,
              status: "ACTIVE",
              source: "powerplantmatching (fleet-ppm-v1)",
              coords: coordsText,
            });
          } else if (lid === EUROPE_LAYER_IDS.substations || lid === EUROPE_LAYER_IDS.substations50Hz) {
            onInspectAsset({
              name: String(p.name ?? "Substation"),
              kind: p.fifty_hertz ? "50Hertz Substation" : "Substation",
              operator: p.tso ? String(p.tso) : `${String(p.country ?? "")} TSO`,
              metric: `${String(p.kv)} kV`,
              status: p.uc ? "UNDER CONST." : "ACTIVE",
              source: osm,
              coords: coordsText,
            });
          } else if (lid === EUROPE_LAYER_IDS.hvdc || lid === EUROPE_LAYER_IDS.hvdcElia) {
            onInspectAsset({
              name: String(p.name ?? "HVDC link"),
              kind: p.elia_group ? "Elia Group HVDC" : "HVDC Interconnector",
              operator: p.operators ? String(p.operators) : "Interconnector",
              metric: `${Number(p.mw ?? 0).toLocaleString("en")} MW · ${String(p.km ?? "?")} km`,
              status: p.uc ? "UNDER CONST." : "ACTIVE",
              source: osm,
              coords: coordsText,
            });
          } else if (lid === EUROPE_LAYER_IDS.projects) {
            onInspectAsset({
              name: `TYNDP project ${String(p.id ?? "")}`,
              kind: String(p.kind ?? "project").replace("_", " "),
              operator: p.year ? `Planned ${String(p.year)}` : "Planned",
              metric: p.kv ? `${String(p.kv)} kV` : "HVDC",
              status: String(p.status ?? "").replaceAll("_", " ").toUpperCase(),
              source: "TYNDP 2020 via PyPSA-Eur (CC BY 4.0)",
              coords: coordsText,
            });
          } else {
            const from = p.from ? String(p.from) : null;
            const to = p.to ? String(p.to) : null;
            onInspectAsset({
              name: from && to ? `${from} – ${to}` : "Transmission line",
              kind: p.tie
                ? "Cross-border line"
                : p.fifty_hertz
                  ? "50Hertz TSO line"
                  : "TSO line",
              operator: p.tso ? String(p.tso) : `${String(p.countries ?? "")} TSO`,
              metric: `${String(p.kv)} kV · ${String(p.circuits ?? 1)}× · ${Number(p.mva ?? 0).toLocaleString("en")} MVA`,
              status: p.uc ? "UNDER CONST." : "ACTIVE",
              source: osm,
              coords: coordsText,
            });
          }
          return;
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
      }}
      style={{ position: "absolute", inset: 0 }}
    >
      <SidebarPadding cover={cover} />
      <MapCameraController cameraTarget={cameraTarget} scenario={scenario} hasDrawer={simStage > 0} />
      <EuropeGridLayers toggles={toggles} dimmed={simStage >= 2} />
      <BelgiumGridLayers
        grid={grid}
        toggles={toggles}
        scenario={scenario}
        simStage={simStage}
        simPins={simPins}
        selectedPinId={selectedPinId}
        onInspectAsset={(a) => onInspectAsset(a)}
      />
      <EventRadiusLayers events={events} visible={toggles.events && simStage === 0} />
      <WeatherLayers
        items={weather}
        visible={toggles.weather && simStage === 0}
        onInspect={onInspectAsset}
      />
      <AttributionControl
        compact
        position="bottom-right"
        customAttribution={toggles.europeGrid || toggles.plants ? EUROPE_GRID_ATTRIBUTION : undefined}
      />
      <NavigationControl position="bottom-right" showCompass={false} />
      <ScaleControl position="bottom-right" unit="metric" />
    </Map>
  );
}
