"use client";

// The full-size map of the home page: Belgium (Elia) 220-380 kV active & inactive infrastructure,
// interactive social-media attack simulation pins, smooth regional zoom, and active event pins.
import "maplibre-gl/dist/maplibre-gl.css";

import * as maplibregl from "maplibre-gl";
import { type RefObject, useEffect, useRef } from "react";
import Map, {
  AttributionControl,
  NavigationControl,
  ScaleControl,
  type MapProps,
  useMap,
} from "react-map-gl/maplibre";
import { findSimPinById, type RebalanceOption, type SimNewsPin, type SimStage } from "./attack-simulation";
import {
  type BelgiumGridData,
  BelgiumGridLayers,
  type CameraTarget,
  type LayerToggles,
  MapCameraController,
} from "./belgium-grid-layers";
import { BASEMAP_STYLE, BELGIUM_BOUNDS, MAP_ID } from "./config";
import { lengthPx } from "./css-length";
import type { PinGroup } from "./event-groups";
import { EventPins } from "./event-pins";
import { KeepSelectionVisible } from "./keep-selection-visible";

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
  const fitted = useRef(false);

  useEffect(() => {
    const map = current?.getMap();
    if (!map) return;
    const container = map.getContainer();
    const { top = 0, right = 0, bottom = 0 } = map.getPadding();
    const padding = { top, right, bottom, left: lengthPx(container, cover) };

    if (!fitted.current) {
      fitted.current = true;
      map.setPadding(padding);
      map.fitBounds(BELGIUM_AREA, { padding: { top: 76, bottom: 36, left: 32, right: 32 }, duration: 0 });
      return;
    }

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
  simStage,
  previewOption,
  selectedPinId,
  onSelectPin,
  cameraTarget,
}: {
  cover: string;
  groups: readonly PinGroup[];
  selected: PinGroup | null;
  onSelect: (key: string | null) => void;
  panelRef: RefObject<HTMLElement | null>;
  grid: BelgiumGridData | undefined;
  toggles: LayerToggles;
  simStage: SimStage;
  previewOption: RebalanceOption | null;
  selectedPinId: string | null;
  onSelectPin: (pin: SimNewsPin) => void;
  cameraTarget: CameraTarget | null;
}) {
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
      interactiveLayerIds={simStage > 0 ? ["sim-pins-core"] : undefined}
      onClick={(event) => {
        const hit = event.features?.find((f) => f.layer?.id === "sim-pins-core");
        const pinId = hit?.properties?.id;
        if (typeof pinId === "string") {
          const found = findSimPinById(pinId);
          if (found) {
            onSelectPin(found);
            return;
          }
        }
        onSelect(null);
      }}
      style={{ position: "absolute", inset: 0 }}
    >
      <SidebarPadding cover={cover} />
      <MapCameraController cameraTarget={cameraTarget} hasDrawer={simStage > 0} />
      <BelgiumGridLayers
        grid={grid}
        toggles={toggles}
        simStage={simStage}
        previewOption={previewOption}
        selectedPinId={selectedPinId}
      />
      <EventPins groups={groups} selectedKey={selected?.key ?? null} onSelect={onSelect} />
      <KeepSelectionVisible point={selected} cover={cover} panelRef={panelRef} />
      <AttributionControl compact position="bottom-right" />
      <NavigationControl position="bottom-right" showCompass={false} />
      <ScaleControl position="bottom-right" unit="metric" />
    </Map>
  );
}
