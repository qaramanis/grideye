"use client";

// The full-size map of the home page, from the map of the demetra project: zoom buttons, scale and
// attribution in the bottom right corner, and a pin for each active event (TASKS.md T7.8).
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
import { BASEMAP_STYLE, ELIA_GROUP_BOUNDS, MAP_ID } from "./config";
import { lengthPx } from "./css-length";
import type { PinGroup } from "./event-groups";
import { EventPins } from "./event-pins";
import { KeepSelectionVisible } from "./keep-selection-visible";

// MapLibre 6 loads its worker from a separate file. The default address of that file is not correct
// in a bundle, so give the address of the copy that the bundler emits.
maplibregl.setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).href);

const [WEST, SOUTH, EAST, NORTH] = ELIA_GROUP_BOUNDS;
const ELIA_GROUP_AREA: [number, number, number, number] = [WEST, SOUTH, EAST, NORTH];

/** The space in px between the Elia Group area and the edges of the first view. */
const FIT_PADDING = 24;

/** The first view of the map: the Elia Group area. `SidebarPadding` fits it again past the sidebar. */
const INITIAL_VIEW: NonNullable<MapProps["initialViewState"]> = {
  bounds: ELIA_GROUP_AREA,
  fitBoundsOptions: { padding: FIT_PADDING },
};

/**
 * Keeps the left camera padding equal to the strip of the map under the sidebar (`cover`). Then the
 * zoom buttons zoom on the centre of the part of the map that a person sees, and a fit puts its area
 * in that part. The first time, it fits the Elia Group area again. After that, it moves the centre
 * by the same amount as the padding, so the map does not move when the sidebar opens or closes.
 */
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
      map.fitBounds(ELIA_GROUP_AREA, { padding: FIT_PADDING, duration: 0 });
      return;
    }

    // The point that is at the centre of the new padded area now becomes the centre. The map has no
    // rotation and no pitch, so no point moves on the screen.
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
}: {
  cover: string;
  /** The event pins. */
  groups: readonly PinGroup[];
  /** The selected pin, or null. */
  selected: PinGroup | null;
  /** A key: a pin was selected. Null: a click on the map away from the pins. */
  onSelect: (key: string | null) => void;
  panelRef: RefObject<HTMLElement | null>;
}) {
  return (
    <Map
      id={MAP_ID}
      mapLib={maplibregl}
      initialViewState={INITIAL_VIEW}
      mapStyle={BASEMAP_STYLE}
      minZoom={2}
      maxZoom={18}
      // North is always up.
      dragRotate={false}
      pitchWithRotate={false}
      touchPitch={false}
      maxPitch={0}
      attributionControl={false}
      onLoad={(event) => event.target.touchZoomRotate.disableRotation()}
      onClick={() => onSelect(null)}
      style={{ position: "absolute", inset: 0 }}
    >
      <SidebarPadding cover={cover} />
      <EventPins groups={groups} selectedKey={selected?.key ?? null} onSelect={onSelect} />
      <KeepSelectionVisible point={selected} cover={cover} panelRef={panelRef} />
      <AttributionControl compact position="bottom-right" />
      <NavigationControl position="bottom-right" showCompass={false} />
      <ScaleControl position="bottom-right" unit="metric" />
    </Map>
  );
}
