"use client";

// Moves the map when the selected pin is not in the part of the map that a person sees: under the
// sidebar, under the event panel, or near an edge (from the map of the demetra project). It runs only
// when the selection changes: the map must not move when the sidebar opens or closes (CLAUDE.md §10).
import { type RefObject, useEffect, useEffectEvent } from "react";
import { useMap } from "react-map-gl/maplibre";
import { lengthPx } from "./css-length";

/** The selected pin stays this number of px or more from the edges of the free part of the map. */
const MARGIN = 48;

export function KeepSelectionVisible({
  point,
  cover,
  panelRef,
}: {
  /** The selected pin, or null. */
  point: { key: string; longitude: number; latitude: number } | null;
  /** The strip at the left of the map that the sidebar covers, as a CSS length. */
  cover: string;
  panelRef: RefObject<HTMLElement | null>;
}) {
  const { current } = useMap();
  const key = point?.key ?? null;
  const longitude = point?.longitude ?? 0;
  const latitude = point?.latitude ?? 0;

  // It reads the newest cover and panel, but a change of the cover does not start it.
  const reveal = useEffectEvent(() => {
    const map = current?.getMap();
    if (!map) return;
    const container = map.getContainer();
    const box = container.getBoundingClientRect();
    let left = lengthPx(container, cover) + MARGIN;
    let right = box.width - MARGIN;
    let bottom = box.height - MARGIN;
    const top = MARGIN;
    const panel = panelRef.current?.getBoundingClientRect();
    if (panel && panel.width > 0) {
      // A panel at the left (desktop) covers a column; a panel at the bottom (phone) covers a row.
      if (panel.width < box.width / 2) left = Math.max(left, panel.right - box.left + MARGIN);
      else bottom = Math.min(bottom, panel.top - box.top - MARGIN);
    }
    // When the free part is too small for the margins, the pin goes to its centre.
    if (right < left) left = right = (left + right) / 2;
    if (bottom < top) bottom = top;
    const pin = map.project([longitude, latitude]);
    const shift = (position: number, low: number, high: number) =>
      position < low ? position - low : position > high ? position - high : 0;
    const dx = shift(pin.x, left, right);
    const dy = shift(pin.y, top, bottom);
    if (dx !== 0 || dy !== 0) map.panBy([dx, dy], { duration: 350 });
  });

  useEffect(() => {
    if (key === null) return;
    // One frame: the panel of the new selection is then in the page.
    const frame = requestAnimationFrame(() => reveal());
    return () => cancelAnimationFrame(frame);
  }, [key, longitude, latitude]);

  return null;
}
